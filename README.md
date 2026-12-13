# Sortir les gones — données

Collecte quotidienne des événements pour enfants (0–12 ans) dans la Métropole de Lyon.

- **Source :** [DATAtourisme](https://www.data.gouv.fr/datasets/datatourisme-la-base-nationale-des-donnees-publiques-dinformation-touristique-en-open-data), export quotidien sur data.gouv.fr. Aucune clé ni compte nécessaire.
- **Licence des données :** Licence Ouverte 2.0 (Etalab). La source et la date de mise à jour sont citées dans l'appli.
- **On ne garde que des faits :** titre, date, heure, lieu, âge, gratuit/payant et lien vers le site de l'organisateur. Pas de texte de description ni d'image.

## Fichiers produits (`data/`)
| Fichier | Contenu |
|---|---|
| `evenements.json` | événements publiés dans l'appli |
| `a-verifier.json` | cas douteux, à relire une fois par semaine |
| `meta.json` | date de mise à jour, source, compteurs |
| `agenda.json` | sélection manuelle de l'agenda (mercredis et week-ends, par tranche d'âge) |
| `activites.json` | catalogue d'activités (lieux permanents : piscines, escalade, médiathèques, théâtres…), avec `retire: true` pour les cartes retirées |
| `activites-meta.json` | bilan du catalogue : sources, colonnes repérées, erreurs |
| `moderation-etat.json` | état cumulé de la revue (validés, retirés, agenda, cartes retirées) |

## Revue (page /revue.html du site beta)
La page lit les fichiers ci-dessus et produit un fichier `config/moderation/AAAA-MM-JJ-HHMM.json` à déposer dans ce dépôt.
Champs possibles (tous facultatifs) : `valides`, `retires` (événements), `agenda` (`[{id, creneau: "2026-W52-mer" | "2026-W52-we", tranches: ["0-3","4-6","7-9","10-12"]}]`, tranches vides = retiré de l'agenda), `activites_retires`, `activites_remis`.

## Catalogue d'activités
`scripts/activites.mjs` (lancé par la collecte du lundi, ou tant que le catalogue est vide) interroge les portails open data listés dans `config/activites.json` : Data ES (Ministère des Sports) et Basilic (Ministère de la Culture), Licence Ouverte 2.0. Faits uniquement : nom, type, adresse, coordonnées, propriétaire public/privé, lien.
Si une source est en panne, les cartes de la semaine précédente sont gardées et l'erreur est notée dans `activites-meta.json`.

## Fonctionnement
GitHub Actions lance `scripts/collecte.mjs` chaque nuit (`.github/workflows/collecte.yml`) et enregistre les fichiers dans `data/`.
L'appli lit `data/evenements.json` directement sur GitHub : **aucun redéploiement Netlify par jour, donc aucun crédit Netlify consommé.**

## Tester en local
```
node scripts/collecte.mjs --csv test/exemple.csv
node scripts/activites.mjs --fixtures test/activites
```

## Périmètre et saisie manuelle (13 déc. 2026)
- `config/perimetre.json` : communes écartées des événements et du catalogue (pour l'instant : **Villeurbanne**). Les agendas OpenAgenda de Villeurbanne sont en pause (`actif: false`).
- `config/evenements-manuels.json` : événements saisis à la main (curation, faits + lien officiel). Ils sont ajoutés chaque nuit à `evenements.json` et peuvent être mis dans l'agenda.
- `config/moderation/2026-12-13-1100.json` : premier agenda (vacances de Noël, créneaux `2026-W53-mer` et `2026-W53-we`).

## Atelier de curation (13 déc. 2026)
Page « Atelier de curation » (artifact claude.ai) en trois écrans : trier l'agenda, compléter les fiches, créer une carte. Elle lit et écrit ce dépôt via le connecteur GitHub.
- Créneaux de l'agenda : `AAAA-Wss-sem` (lun., mar., jeu., ven.), `AAAA-Wss-mer`, `AAAA-Wss-we` (ven. soir → dim. soir).
- `config/fiches-activites.json` : fiches complétées (modèle `tech/modele-fiche-activite.md`), jointes chaque nuit aux cartes du catalogue (champ `fiche`, `statut`) par `scripts/fiches.mjs`. Un id `act-m…` = activité créée à la main.
- Les événements créés à la main vont dans `config/evenements-manuels.json`, avec un bloc facultatif `revendication: {possible, statut, par}`.

## Site (dossier `site/`, 13 déc. 2026)
Maquette V1 du site : `site/index.html` (Agenda, accueil) et `site/activites.html` (catalogue des lieux + fiche détaillée). Pages statiques, données intégrées pour l'instant. `netlify.toml` publie `site/` sans build. Détails : `site/LISEZMOI.md`.
