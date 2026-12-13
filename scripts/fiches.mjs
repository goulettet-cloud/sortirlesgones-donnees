// Fiches complétées dans l'atelier de curation (config/fiches-activites.json).
// Clé = id de la carte du catalogue : la fiche est jointe à la carte (champ "fiche").
// Id "act-m…" = activité créée à la main : une carte est ajoutée au catalogue.
import { readFile } from 'node:fs/promises';

export async function lireFiches() {
  try { return JSON.parse(await readFile('config/fiches-activites.json', 'utf8')).fiches || {}; }
  catch (e) { return {}; }
}

export function appliquerFiches(cartes, fiches) {
  const parId = new Map(cartes.map(a => [a.id, a]));
  for (const [id, f] of Object.entries(fiches)) {
    const statut = (f.provenance && f.provenance.statut) || 'brouillon';
    let a = parId.get(id);
    if (!a) {
      if (f.origine !== 'saisie') continue;              // carte d'une source disparue : on ne recrée rien
      const l = f.lieu || {};
      a = { id, nom: f.titre || '', categories: [f.discipline || f.categorie || 'autre'], types: [],
        organisateur_type: f.organisateur && f.organisateur.type === 'prive' ? 'prive' : 'public',
        lieu: { adresse: l.adresse || '', cp: l.code_postal || '', commune: l.commune || '', lat: l.lat, lng: l.lon },
        url: (f.organisateur && f.organisateur.site_web) || '', source: 'curation', source_id: id,
        licence: 'Faits relevés par Sortir les gones', attribution: 'Sélection Sortir les gones', retire: false };
      cartes.push(a); parId.set(id, a);
    }
    a.fiche = f;
    a.statut = statut;
  }
  return cartes;
}
