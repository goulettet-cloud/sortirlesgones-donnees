// Sortir les gones — catalogue d'activités (lieux permanents) depuis l'open data
// Sources : config/activites.json (portails Opendatasoft : Data ES, Basilic…), Licence Ouverte 2.0.
// Node 20+, aucune dépendance. Usage :
//   node scripts/activites.mjs                     -> interroge les portails
//   node scripts/activites.mjs --fixtures dossier  -> lit <id>-meta.json et <id>.json (tests)
// Produit : data/activites.json (cartes, avec "retire": true pour celles retirées en revue)
//           data/activites-meta.json (compteurs, colonnes repérées, erreurs)

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { lireFiches, appliquerFiches } from './fiches.mjs';
import { createHash } from 'node:crypto';

const conf = JSON.parse(await readFile('config/activites.json', 'utf8'));
const B = conf.bbox;
const fx = process.argv.indexOf('--fixtures');
const FIX = fx > 0 ? process.argv[fx + 1] : null;
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const today = new Date().toISOString().slice(0, 10);

async function getJSON(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} sur ${url.split('?')[0]}`);
  return r.json();
}

// Repère la colonne réelle parmi les candidats : nom exact d'abord, puis nom ou libellé qui contient le mot.
function reperer(fields, candidats = []) {
  for (const c of candidats) { const f = fields.find(x => x.name === c); if (f) return f.name; }
  for (const c of candidats) {
    const f = fields.find(x => norm(x.name).includes(norm(c)) || norm(x.label).includes(norm(c)));
    if (f) return f.name;
  }
  return null;
}

function typeProprietaire(v) {
  const t = norm(Array.isArray(v) ? v.join(' ') : v);
  if (!t) return 'inconnu';
  if (/commun|intercommun|metropole|departement|region|etat|public|regie|municipal/.test(t)) return 'public';
  if (/prive|association|commercial|societe|entreprise|particulier/.test(t)) return 'prive';
  return 'inconnu';
}

async function source(s) {
  const meta = FIX ? JSON.parse(await readFile(`${FIX}/${s.id}-meta.json`, 'utf8'))
    : await getJSON(`${s.portail}/api/explore/v2.1/catalog/datasets/${s.dataset}`);
  const fields = meta.fields || (meta.dataset && meta.dataset.fields) || [];
  const geo = (fields.find(f => f.type === 'geo_point_2d') || {}).name;
  if (!geo) throw new Error('pas de colonne de coordonnées (geo_point_2d)');
  const col = Object.fromEntries(Object.entries(s.champs).map(([k, c]) => [k, reperer(fields, c)]));
  if (!col.nom || !col.type) throw new Error('colonnes nom/type introuvables parmi : ' + fields.map(f => f.name).join(', '));
  const where = `in_bbox(${geo}, ${B.latMin}, ${B.lngMin}, ${B.latMax}, ${B.lngMax})`;
  const rows = FIX ? JSON.parse(await readFile(`${FIX}/${s.id}.json`, 'utf8'))
    : await getJSON(`${s.portail}/api/explore/v2.1/catalog/datasets/${s.dataset}/exports/json?where=${encodeURIComponent(where)}&limit=-1`);

  const val = (r, k) => { const v = col[k] ? r[col[k]] : ''; return Array.isArray(v) ? v.join(', ') : (v ?? ''); };
  const groupes = new Map(); let ignores = 0;
  for (const r of rows) {
    const g = r[geo] || {}; const lat = +g.lat, lng = +g.lon;
    if (!(lat >= B.latMin && lat <= B.latMax && lng >= B.lngMin && lng <= B.lngMax)) { ignores++; continue; }
    const cp = String(val(r, 'cp')).trim();
    if (cp && !cp.startsWith('69')) { ignores++; continue; }
    const nom = String(val(r, 'nom')).trim(); if (!nom) { ignores++; continue; }
    const texte = norm(`${val(r, 'type')} ${val(r, 'famille')} ${nom}`);
    if ((s.exclure || []).some(m => texte.includes(norm(m)))) { ignores++; continue; }
    const regle = s.regles.find(x => x.mots.some(m => texte.includes(norm(m))));
    if (!regle) { ignores++; continue; }
    // une installation = une carte (Data ES décrit chaque bassin, chaque mur… séparément)
    const sid = String(val(r, 'id') || `${norm(nom)}|${cp}`);
    const a = groupes.get(sid) || {
      id: 'act-' + createHash('sha1').update(`${s.id}:${sid}`).digest('hex').slice(0, 10),
      nom, categories: [], types: [], organisateur_type: typeProprietaire(val(r, 'proprietaire')),
      lieu: { adresse: String(val(r, 'adresse')).trim(), cp, commune: String(val(r, 'commune')).trim(), lat, lng },
      url: String(val(r, 'url')).trim(), source: s.id, source_id: sid, licence: s.licence, attribution: s.nom,
      statut: 'brouillon', retire: false,
    };
    if (!a.categories.includes(regle.categorie)) a.categories.push(regle.categorie);
    const ty = String(val(r, 'type')).trim(); if (ty && !a.types.includes(ty)) a.types.push(ty);
    groupes.set(sid, a);
  }
  return { cartes: [...groupes.values()], colonnes: { geo, ...col }, lus: rows.length, ignores };
}

// ---------- Retraits faits en revue (config/moderation/*.json) ----------
const retires = new Set();
try {
  for (const f of (await readdir('config/moderation')).filter(f => f.endsWith('.json')).sort()) {
    try { const m = JSON.parse(await readFile('config/moderation/' + f, 'utf8'));
      (m.activites_retires || []).forEach(id => retires.add(String(id)));
      (m.activites_remis || []).forEach(id => retires.delete(String(id)));
    } catch (e) { console.log('Modération : fichier illisible', f); }
  }
} catch (e) { /* pas de modération */ }

// on garde la date d'ajout des cartes déjà connues, et les cartes d'une source en panne
let avant = [];
try { avant = JSON.parse(await readFile('data/activites.json', 'utf8')); } catch (e) { /* premier passage */ }
const dejaVu = new Map(avant.map(a => [a.id, a]));

const cartes = [], bilan = [];
for (const s of conf.sources.filter(x => x.actif)) {
  try {
    const r = await source(s);
    for (const a of r.cartes) a.ajoute_le = (dejaVu.get(a.id) || {}).ajoute_le || today;
    cartes.push(...r.cartes);
    bilan.push({ source: s.id, nom: s.nom, lus: r.lus, cartes: r.cartes.length, ignores: r.ignores, colonnes: r.colonnes });
    console.log(`${s.id} : ${r.lus} lus, ${r.cartes.length} cartes`);
  } catch (err) {
    const garde = avant.filter(a => a.source === s.id);
    cartes.push(...garde);
    bilan.push({ source: s.id, nom: s.nom, erreur: err.message, cartes_conservees: garde.length });
    console.log(`${s.id} : ERREUR ${err.message} (on garde ${garde.length} cartes de la veille)`);
  }
}
// périmètre : communes mises de côté (config/perimetre.json) -> cartes marquées retirées
let exclues = [];
try { exclues = (JSON.parse(await readFile('config/perimetre.json', 'utf8')).communes_exclues || []).map(c => norm(c).replace(/[^a-z]/g, '')); } catch (e) { /* pas de fichier */ }
const hors = a => exclues.some(c => norm(a.lieu && a.lieu.commune).replace(/[^a-z]/g, '').startsWith(c));
appliquerFiches(cartes, await lireFiches());            // fiches complétées dans l'atelier
for (const a of cartes) a.retire = retires.has(a.id) || hors(a);
cartes.sort((a, b) => (a.categories[0] || '').localeCompare(b.categories[0]) || a.nom.localeCompare(b.nom, 'fr'));

await mkdir('data', { recursive: true });
await writeFile('data/activites.json', JSON.stringify(cartes, null, 1));
await writeFile('data/activites-meta.json', JSON.stringify({
  maj: new Date().toISOString(), total: cartes.length, retirees: cartes.filter(a => a.retire).length, sources: bilan,
}, null, 1));
console.log(`Catalogue : ${cartes.length} cartes (${cartes.filter(a => a.retire).length} retirées)`);
