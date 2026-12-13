// Sortir les gones — collecte quotidienne des événements
// Sources : DATAtourisme (Licence Ouverte 2.0) + agendas OpenAgenda listés dans config/openagenda.json
// La clé OpenAgenda est lue dans la variable d'environnement OPENAGENDA_KEY (secret GitHub), jamais écrite dans le code.
// Node 20+, aucune dépendance. Usage :
//   node scripts/collecte.mjs                 -> télécharge l'export du jour sur data.gouv.fr
//   node scripts/collecte.mjs --csv fichier   -> lit un CSV local (tests)
// Produit : data/evenements.json (publiés), data/a-verifier.json (cas douteux), data/meta.json,
//           data/agenda.json (sélection de la revue), data/moderation-etat.json
//           et, le lundi (ou si le catalogue n'existe pas encore), le catalogue d'activités via scripts/activites.mjs

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { lireFiches, appliquerFiches } from './fiches.mjs';

const DATASET = '5b598be088ee387c0c353714'; // DATAtourisme sur data.gouv.fr
const JOURS = 90;                            // on garde les événements des 90 prochains jours
// Métropole de Lyon : codes postaux 69xxx + cadre géographique (approximation à affiner)
const BBOX = { latMin: 45.64, latMax: 45.93, lngMin: 4.68, lngMax: 5.08 };

// Mots-clés forts : public enfant certain -> publié. Mots-clés faibles : possible -> « à vérifier ».
const OUI = ['jeune public', 'enfant', 'conte', 'marionnette', 'guignol', 'bebe', 'tout-petit', 'tout petit', 'cine-gouter', 'cine gouter', 'kids', 'junior', 'chasse aux tresors', 'chasse aux oeufs', 'pere noel', 'spectacle familial'];
const PEUT_ETRE = ['famille', 'familial', 'atelier', 'lecture', 'ludotheque', 'jeux', 'gouter', 'tous publics', 'tout public', 'cirque', 'magie', 'animaux', 'ferme', 'dinosaure'];
const NON = ['salon professionnel', 'b2b', 'dégustation', 'degustation', 'vin ', 'oenolog', 'œnolog', 'soirée', 'clubbing', 'afterwork', 'dj set', 'speed dating', 'réservé aux adultes', '18 ans et plus', '+18', 'conférence', 'colloque', 'congrès', 'assemblée générale'];

// ---------- CSV (RFC 4180 : guillemets, virgules et retours à la ligne dans les champs) ----------
function parseCSV(txt) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Les noms de colonnes de l'export peuvent évoluer : on les repère par mots-clés.
function colonnes(header) {
  const h = header.map(norm);
  // les mots-clés sont essayés dans l'ordre (le plus précis d'abord)
  const find = (...keys) => { for (const k of keys) { const i = h.findIndex(x => x.includes(k)); if (i >= 0) return i; } return -1; };
  return {
    id: find('uri', 'identifiant', 'id du poi'), titre: find('nom_du_poi', 'titre', 'label', 'nom'),
    types: find('categorie', 'type'), periodes: find('period'), lat: find('latitude'), lng: find('longitude'),
    adresse: find('adresse'), cp: find('code_postal', 'commune', 'postalcode'), contacts: find('contact'),
    desc: find('description', 'comment'), maj: find('mise_a_jour', 'lastupdate'), createur: find('createur', 'creator'),
  };
}

// ---------- Téléchargement ----------
async function exportDuJour() {
  const r = await fetch(`https://www.data.gouv.fr/api/1/datasets/${DATASET}/`);
  if (!r.ok) throw new Error(`data.gouv.fr ${r.status}`);
  const ds = await r.json();
  const res = ds.resources || [];
  // priorité : export « événements » (FMA), sinon l'export de la région Auvergne-Rhône-Alpes
  const pick = res.find(x => /fma/i.test(x.title || x.url)) || res.find(x => /reg-ara/i.test(x.title || x.url));
  if (!pick) throw new Error('Export DATAtourisme introuvable : ' + res.map(x => x.title).join(', '));
  console.log('Fichier source :', pick.title, pick.url);
  const f = await fetch(pick.url);
  if (!f.ok) throw new Error(`Téléchargement ${f.status}`);
  return { csv: await f.text(), fichier: pick.title };
}

// ---------- Normalisation ----------
const today = new Date(); today.setHours(0, 0, 0, 0);
const limite = new Date(today); limite.setDate(limite.getDate() + JOURS);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function prochaineDate(periodes) {
  // Les périodes contiennent des dates ISO (début/fin, éventuellement heures) séparées par | # <>
  const out = [];
  for (const p of String(periodes || '').split('|')) {
    const d = p.match(/\d{4}-\d{2}-\d{2}/g); if (!d) continue;
    const h = p.match(/T?(\d{2}):(\d{2})/);
    out.push({ debut: d[0], fin: d[1] || d[0], heure: h ? `${h[1]}:${h[2]}` : '' });
  }
  const t = iso(today), l = iso(limite);
  const futures = out.filter(o => o.fin >= t && o.debut <= l).sort((a, b) => a.debut.localeCompare(b.debut));
  if (!futures.length) return null;
  const o = futures[0];
  // toutes les dates ponctuelles à venir (pour préparer l'agenda 2-3 semaines à l'avance)
  const occurrences = uniqDates(futures.filter(x => x.debut === x.fin && x.debut >= t).map(x => ({ date: x.debut, heure: x.heure })));
  return { ...o, jour: o.debut < t ? t : o.debut, occurrences };
}
// une entrée par jour (la plus tôt), 60 maximum
function uniqDates(list) {
  const m = new Map();
  for (const x of list.sort((a, b) => (a.date + a.heure).localeCompare(b.date + b.heure))) if (!m.has(x.date)) m.set(x.date, x);
  return [...m.values()].slice(0, 60);
}

function lienSource(contacts) {
  const m = String(contacts || '').match(/https?:\/\/[^\s#|<>"]+/);
  return m ? m[0] : '';
}

// titre = titre + types/mots-clés (fiable) ; desc = description (souvent « tarif enfant » : moins fiable)
function classeEnfants(titre, desc = '') {
  const t = norm(titre), d = norm(desc);
  const has = (x, l) => l.some(k => x.includes(norm(k)));
  const ageDe = x => { const m = x.match(/(?:des|a partir de)\s*(\d{1,2})\s*ans/); return m ? +m[1] : null; };
  const at = ageDe(t), ad = ageDe(d);
  if (has(t, NON) || (at != null && at > 12)) return 'ecarte';
  if (has(t, OUI) || (at != null && at <= 10)) return has(d, NON) ? 'a_verifier' : 'publie';
  if (has(d, NON)) return 'ecarte';
  if (has(d, OUI) || (ad != null && ad <= 10) || has(t, PEUT_ETRE)) return 'a_verifier';
  return 'ecarte';
}

function ages(texte) {
  const t = norm(texte);
  const m = t.match(/(?:des|a partir de)\s*(\d{1,2})\s*ans/) || t.match(/(\d{1,2})\s*[-–a]\s*(\d{1,2})\s*ans/);
  if (!m) return { age_min: null, age_max: null };
  return m[2] ? { age_min: +m[1], age_max: +m[2] } : { age_min: +m[1], age_max: 12 };
}

function prix(texte) {
  const t = norm(texte);
  if (/gratuit|entree libre|acces libre/.test(t)) return 'Gratuit';
  if (/\d+([.,]\d+)?\s*(€|euros?)/.test(t)) return 'Payant';
  return '';
}

function transformer(rows) {
  const [header, ...data] = rows;
  const c = colonnes(header);
  if (c.titre < 0 || c.periodes < 0 || c.lat < 0) throw new Error('Colonnes non reconnues : ' + header.join(' | '));
  const g = (r, k) => (c[k] >= 0 ? (r[c[k]] || '').trim() : '');
  const publies = [], douteux = []; let vus = 0;
  for (const r of data) {
    const types = g(r, 'types');
    if (c.types >= 0 && !/event|manifestation|fete|fma|evenement|événement|show|exhibition/i.test(types)) continue;
    const lat = parseFloat(g(r, 'lat').replace(',', '.')), lng = parseFloat(g(r, 'lng').replace(',', '.'));
    if (!(lat >= BBOX.latMin && lat <= BBOX.latMax && lng >= BBOX.lngMin && lng <= BBOX.lngMax)) continue;
    const [cp, commune] = g(r, 'cp').split('#');
    if (cp && !cp.startsWith('69')) continue;
    const quand = prochaineDate(g(r, 'periodes')); if (!quand) continue;
    vus++;
    const titre = g(r, 'titre'); const desc = g(r, 'desc');
    const texte = `${titre} ${types} ${desc}`;
    const statut = classeEnfants(`${titre} ${types}`, desc); if (statut === 'ecarte') continue;
    const uri = g(r, 'id');
    const ev = {
      id: 'dt-' + (uri.split('/').pop() || Buffer.from(titre + quand.debut).toString('base64url').slice(0, 12)),
      source: 'datatourisme', source_id: uri, source_url: lienSource(g(r, 'contacts')), lien_evenement: lienSource(g(r, 'contacts')),
      titre, date: quand.jour, debut: quand.debut, fin: quand.fin, heure: quand.heure, occurrences: quand.occurrences,
      lieu: { adresse: g(r, 'adresse'), commune: commune || '', cp: cp || '', lat, lng },
      ...ages(texte), prix: prix(desc), categorie: (types.split(/[|<>#]/).pop() || '').replace(/.*[#/]/, ''),
      statut, licence: 'Licence Ouverte 2.0', attribution: 'DATAtourisme' + (g(r, 'createur') ? ' / ' + g(r, 'createur') : ''), maj_le: g(r, 'maj'),
    };
    (statut === 'publie' ? publies : douteux).push(ev);
  }
  // dédoublonnage simple : même titre normalisé + même jour + même commune
  const seen = new Set(); const uniq = [];
  for (const e of publies.sort((a, b) => a.date.localeCompare(b.date) || a.heure.localeCompare(b.heure))) {
    const k = norm(e.titre).replace(/\W+/g, '') + e.date + norm(e.lieu.commune);
    if (!seen.has(k)) { seen.add(k); uniq.push(e); }
  }
  return { publies: uniq, douteux, vus };
}

// ---------- OpenAgenda ----------
const OA = 'https://api.openagenda.com/v2';
const txt = v => (v && typeof v === 'object') ? (v.fr || Object.values(v)[0] || '') : (v || '');
async function oaGet(path, key) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${OA}${path}${sep}key=${encodeURIComponent(key)}`);
  if (!r.ok) throw new Error(`OpenAgenda ${r.status} sur ${path.split('?')[0]}`);
  return r.json();
}
function oaProchain(ev) {
  const t = iso(today), l = iso(limite);
  const list = [ev.nextTiming, ...(ev.timings || []), ev.firstTiming].filter(Boolean)
    .map(x => ({ b: String(x.begin || ''), e: String(x.end || x.begin || '') }))
    .filter(x => x.b && x.e.slice(0, 10) >= t && x.b.slice(0, 10) <= l)
    .sort((a, b) => a.b.localeCompare(b.b));
  if (!list.length) return null;
  const { date: jour, heure } = paris(list[0].b);
  const occurrences = uniqDates(list.map(x => paris(x.b)).filter(x => x.date >= t && x.date <= l));
  return { jour: jour < t ? t : jour, debut: jour, fin: list[0].e.slice(0, 10), heure, occurrences };
}
// date et heure locales de Lyon (le runner est en UTC : on formate en Europe/Paris)
const fmtParis = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function paris(s) {
  const p = fmtParis.formatToParts(new Date(s));
  const g = k => (p.find(x => x.type === k) || {}).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, heure: `${g('hour')}:${g('minute')}` };
}
async function openAgenda() {
  const key = process.env.OPENAGENDA_KEY;
  if (!key) { console.log('OpenAgenda : pas de clé (OPENAGENDA_KEY), source ignorée.'); return { publies: [], douteux: [], vus: 0, erreurs: [] }; }
  const conf = JSON.parse(await readFile('config/openagenda.json', 'utf8'));
  const publies = [], douteux = [], erreurs = []; let vus = 0;
  for (const a of conf.agendas.filter(x => x.actif)) {
    try {
      const found = await oaGet(`/agendas?slug[]=${encodeURIComponent(a.slug)}`, key);
      const ag = (found.agendas || [])[0];
      if (!ag) throw new Error('agenda introuvable');
      let after = null, n = 0;
      do {
        const q = `/agendas/${ag.uid}/events?size=300&detailed=1&monolingual=fr&relative[]=current&relative[]=upcoming` + (after ? after.map(v => `&after[]=${encodeURIComponent(v)}`).join('') : '');
        const res = await oaGet(q, key);
        for (const ev of res.events || []) {
          const loc = ev.location || {};
          const lat = +loc.latitude, lng = +loc.longitude;
          if (!(lat >= BBOX.latMin && lat <= BBOX.latMax && lng >= BBOX.lngMin && lng <= BBOX.lngMax)) continue;
          const quand = oaProchain(ev); if (!quand) continue;
          vus++;
          const titre = txt(ev.title);
          const texte = `${titre} ${(txt(ev.keywords) && [].concat(txt(ev.keywords)).join(' ')) || ''} ${txt(ev.description)} ${txt(ev.longDescription)} ${txt(ev.conditions)}`;
          const am = ev.age && ev.age.min != null ? +ev.age.min : null, aM = ev.age && ev.age.max != null ? +ev.age.max : null;
          const kw = [].concat(txt(ev.keywords) || []).join(' ');
          let statut = classeEnfants(`${titre} ${kw}`, `${txt(ev.description)} ${txt(ev.longDescription)} ${txt(ev.conditions)}`);
          // l'âge indiqué par l'organisateur prime : jusqu'à 8 ans -> publié ; 9-12 ans -> à vérifier ; au-delà -> écarté
          if (am != null) statut = am <= 8 ? (statut === 'ecarte' && aM == null ? 'a_verifier' : 'publie') : am <= 12 ? 'a_verifier' : 'ecarte';
          if (statut === 'ecarte') continue;
          const reg = (ev.registration || []).find(r => r && r.type === 'link');
          // lien affiché aux parents : site de l'organisateur (inscription, puis liens de l'événement, puis site du lieu) ; jamais la page OpenAgenda
          const liens = [].concat(ev.links || []).map(x => (x && (x.link || x.url)) || '').filter(u => /^https?:\/\//.test(u) && !/openagenda\.com/.test(u));
          const lienEv = (reg && reg.value) || liens[0] || loc.website || '';
          const e = {
            id: 'oa-' + ev.uid, source: 'openagenda', source_id: String(ev.uid),
            source_url: lienEv, lien_evenement: lienEv,
            source_ref: ev.slug ? `https://openagenda.com/${a.slug}/events/${ev.slug}` : '',
            titre, date: quand.jour, debut: quand.debut, fin: quand.fin, heure: quand.heure, occurrences: quand.occurrences,
            lieu: { nom: loc.name || '', adresse: loc.address || '', commune: loc.city || '', cp: loc.postalCode || '', lat, lng, site: loc.website || '' },
            age_min: am, age_max: aM, prix: prix(txt(ev.conditions)), categorie: '',
            statut, licence: a.licence, attribution: `OpenAgenda / ${a.nom}`, maj_le: ev.updatedAt || '',
          };
          (statut === 'publie' ? publies : douteux).push(e);
        }
        after = res.after && (res.events || []).length ? res.after : null;
      } while (after && ++n < 10);
      console.log(`OpenAgenda ${a.slug} : OK`);
    } catch (err) { erreurs.push(`${a.slug} : ${err.message}`); console.log(`OpenAgenda ${a.slug} : ${err.message}`); }
  }
  return { publies, douteux, vus, erreurs };
}

// ---------- Main ----------
const arg = process.argv.indexOf('--csv');
const { csv, fichier } = arg > 0 ? { csv: await readFile(process.argv[arg + 1], 'utf8'), fichier: process.argv[arg + 1] } : await exportDuJour();
const dt = transformer(parseCSV(csv));
const oa = arg > 0 ? { publies: [], douteux: [], vus: 0, erreurs: [] } : await openAgenda();
// dédoublonnage entre sources : même titre normalisé + même jour + même commune (DATAtourisme gardé en premier)
const cle = e => norm(e.titre).replace(/\W+/g, '') + e.date + norm(e.lieu.commune).replace(/\W+/g, '').slice(0, 10);
const seen = new Set(dt.publies.map(cle));
let publies = [...dt.publies, ...oa.publies.filter(e => !seen.has(cle(e)) && seen.add(cle(e)))]
  .sort((a, b) => a.date.localeCompare(b.date) || a.heure.localeCompare(b.heure));
let douteux = [...dt.douteux, ...oa.douteux];
// ---------- Périmètre (config/perimetre.json) et événements saisis à la main ----------
const normC = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
let exclues = [];
try { exclues = (JSON.parse(await readFile('config/perimetre.json', 'utf8')).communes_exclues || []).map(normC); } catch (e) { /* pas de fichier */ }
const horsPerimetre = e => exclues.some(c => normC(e.lieu && e.lieu.commune).startsWith(c));
publies = publies.filter(e => !horsPerimetre(e));
douteux = douteux.filter(e => !horsPerimetre(e));
try {
  const manuels = (JSON.parse(await readFile('config/evenements-manuels.json', 'utf8')).evenements || [])
    .filter(e => e && e.id && (e.fin || e.date) >= iso(today) && !horsPerimetre(e));
  const ids = new Set(publies.map(e => e.id));
  publies = [...publies, ...manuels.filter(e => !ids.has(e.id))];
  console.log(`Événements saisis à la main : ${manuels.length}`);
} catch (e) { console.log('Événements manuels : fichier absent ou illisible'); }
// ---------- Modération (revue hebdomadaire) ----------
// Chaque fichier config/moderation/*.json contient (tous les champs sont facultatifs) :
//   "valides": [ids], "retires": [ids]                     -> événements
//   "agenda": [{ "id", "creneau": "2026-W52-sem" | "2026-W52-mer" | "2026-W52-we", "tranches": ["0-3", ...] }]
//             (tranches vides = retiré de l'agenda)
//   "activites_retires": [ids], "activites_remis": [ids]   -> cartes du catalogue d'activités
// Les fichiers sont lus dans l'ordre des noms : le plus récent l'emporte.
// Un événement retiré ne revient jamais ; un événement validé est publié même s'il était « à vérifier ».
const valides = new Set(), retires = new Set(), actRetires = new Set();
const agendaSel = new Map(); // "id|creneau" -> { id, creneau, tranches }
try {
  for (const f of (await readdir('config/moderation')).filter(f => f.endsWith('.json')).sort()) {
    try { const m = JSON.parse(await readFile('config/moderation/' + f, 'utf8'));
      (m.valides || []).forEach(id => { valides.add(String(id)); retires.delete(String(id)); });
      (m.retires || []).forEach(id => { retires.add(String(id)); valides.delete(String(id)); });
      for (const a of m.agenda || []) {
        if (!a || !a.id || !/^\d{4}-W\d{2}-(sem|mer|we)$/.test(a.creneau || '')) continue;
        const k = `${a.id}|${a.creneau}`;
        if ((a.tranches || []).length) agendaSel.set(k, { id: String(a.id), creneau: a.creneau, tranches: a.tranches.map(String) });
        else agendaSel.delete(k);
      }
      (m.activites_retires || []).forEach(id => actRetires.add(String(id)));
      (m.activites_remis || []).forEach(id => actRetires.delete(String(id)));
    } catch (e) { console.log('Modération : fichier illisible', f); }
  }
} catch (e) { /* pas encore de dossier de modération */ }
// un événement choisi pour l'agenda est forcément validé
for (const a of agendaSel.values()) { valides.add(a.id); retires.delete(a.id); }
const promus = douteux.filter(e => valides.has(e.id));
publies = [...publies.filter(e => !retires.has(e.id)), ...promus.map(e => ({ ...e, statut: 'publie' }))]
  .sort((a, b) => a.date.localeCompare(b.date) || a.heure.localeCompare(b.heure));
douteux = douteux.filter(e => !retires.has(e.id) && !valides.has(e.id));
await mkdir('data', { recursive: true });
await writeFile('data/evenements.json', JSON.stringify(publies, null, 1));
await writeFile('data/a-verifier.json', JSON.stringify(douteux, null, 1));
// ---------- Agenda (sélection manuelle : mercredis et week-ends) ----------
// Lundi de la semaine ISO "AAAA-Wss" -> dates du créneau
function datesCreneau(c) {
  const [, y, w, s] = c.match(/^(\d{4})-W(\d{2})-(sem|mer|we)$/);
  const jan4 = new Date(Date.UTC(+y, 0, 4));
  const lundi = new Date(jan4); lundi.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (+w - 1) * 7);
  const j = n => { const d = new Date(lundi); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  return s === 'sem' ? { debut: j(0), fin: j(4) } : s === 'mer' ? { debut: j(2), fin: j(2) } : { debut: j(4), fin: j(6) };
}
const parId = new Map(publies.map(e => [e.id, e]));
const agenda = [];
for (const a of agendaSel.values()) {
  const e = parId.get(a.id); if (!e) continue;          // événement disparu de la source
  const { debut, fin } = datesCreneau(a.creneau);
  if (fin < iso(today)) continue;                        // créneau passé
  agenda.push({ creneau: a.creneau, creneau_debut: debut, creneau_fin: fin, tranches: a.tranches, evenement: e });
}
agenda.sort((x, y) => x.creneau_debut.localeCompare(y.creneau_debut) || x.evenement.date.localeCompare(y.evenement.date));
await writeFile('data/agenda.json', JSON.stringify(agenda, null, 1));
// ---------- Catalogue d'activités : on applique les retraits chaque jour ----------
try {
  const acts = JSON.parse(await readFile('data/activites.json', 'utf8'));
  appliquerFiches(acts, await lireFiches());            // fiches complétées dans l'atelier
  for (const a of acts) a.retire = actRetires.has(a.id) || horsPerimetre(a);
  await writeFile('data/activites.json', JSON.stringify(acts, null, 1));
} catch (e) { /* catalogue pas encore créé */ }
await writeFile('data/moderation-etat.json', JSON.stringify({
  valides: [...valides], retires: [...retires], agenda: [...agendaSel.values()], activites_retires: [...actRetires],
}));
await writeFile('data/meta.json', JSON.stringify({
  maj: new Date().toISOString(), licence: 'Licence Ouverte 2.0 (Etalab) pour DATAtourisme ; licence propre à chaque agenda OpenAgenda',
  sources: [{ nom: 'DATAtourisme — data.gouv.fr', fichier, dans_la_metropole: dt.vus, publies: dt.publies.length, a_verifier: dt.douteux.length },
            { nom: 'OpenAgenda', dans_la_metropole: oa.vus, publies: oa.publies.length, a_verifier: oa.douteux.length, erreurs: oa.erreurs }],
  publies: publies.length, a_verifier: douteux.length, retires: retires.size, valides: valides.size, agenda: agenda.length,
}, null, 1));
console.log(`DATAtourisme : ${dt.vus} à venir, ${dt.publies.length} publiés · OpenAgenda : ${oa.vus} à venir, ${oa.publies.length} publiés · total publiés : ${publies.length}, à vérifier : ${douteux.length}`);

// ---------- Catalogue d'activités : le lundi, ou s'il n'existe pas encore ----------
// (lancé ici pour ne pas dépendre d'un second workflow GitHub)
let catalogue = false; // vide ou absent -> on (re)tente
try { catalogue = JSON.parse(await readFile('data/activites.json', 'utf8')).length > 0; } catch (e) { /* absent */ }
if (new Date().getDay() === 1 || !catalogue) {
  try { await import('./activites.mjs'); } catch (e) { console.log('Catalogue d\'activités : erreur', e.message); }
}
