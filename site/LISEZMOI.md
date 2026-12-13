# Site Sortir les gones (maquette V1)

Pages statiques, sans étape de construction :

| Fichier | Page |
|---|---|
| `index.html` | Agenda (accueil) : semaines, mercredi / week-end, âges, filtres, météo, favoris |
| `activites.html` | Activités : catalogue des lieux (+ cours à venir), fiche détaillée par lieu (`activites.html#lieu-<id>`) |
| `_headers` | `X-Robots-Tag: noindex` : la beta reste hors des moteurs de recherche |

Liens entre pages : une sortie mène à la fiche de son lieu (`activites.html#lieu-<id>`), un lieu mène à ses sorties (`index.html#sortie-<id>`). Les favoris sont gardés dans le navigateur (clé `slg-favoris`), communs aux deux pages.

Données : pour l'instant **intégrées dans les pages** (agenda de Noël curé le 13 déc. 2026, 28 lieux de la base d'activités). Prochaine étape : les lire depuis `data/agenda.json`, `data/evenements.json` et `data/activites.json` de ce dépôt.

Météo : Open-Meteo (gratuit, sans clé, CC BY 4.0), appelée par le navigateur.

## Mise en ligne sur Netlify
`netlify.toml` (racine du dépôt) publie le dossier `site/` sans commande de build. Pour un déploiement automatique à chaque commit, relier le projet Netlify `sortirlesgones-beta` à ce dépôt (Project configuration > Build & deploy > Link repository), branche de production au choix.

L'atelier de curation (`atelier/`) n'est pas publié : il fonctionne dans claude.ai avec le connecteur GitHub.
