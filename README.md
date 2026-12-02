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

## Fonctionnement
GitHub Actions lance `scripts/collecte.mjs` chaque nuit (`.github/workflows/collecte.yml`) et enregistre les fichiers dans `data/`.
L'appli lit `data/evenements.json` directement sur GitHub : **aucun redéploiement Netlify par jour, donc aucun crédit Netlify consommé.**

## Tester en local
```
node scripts/collecte.mjs --csv test/exemple.csv
```
