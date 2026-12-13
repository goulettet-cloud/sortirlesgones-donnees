# Atelier de curation

Source de la page « Atelier de curation » (publiée sur claude.ai : https://claude.ai/artifact/PGzU9mvvKMbf4KTMHVRYpz).

Trois écrans :
1. **Trier l'agenda** : chaque semaine en trois créneaux (en semaine, mercredi, week-end), 5 à 7 cartes par tranche d'âge.
2. **Compléter les fiches** : champs du modèle de fiche activité, statut brouillon → vérifiée.
3. **Créer une carte** : événement (avec bouton de revendication « C'est mon événement ») ou activité régulière.

La page lit et écrit ce dépôt via le connecteur GitHub de claude.ai :
- `config/moderation/AAAA-MM-JJ-HHMM.json` (tri de l'agenda, retraits)
- `config/evenements-manuels.json` (événements créés)
- `config/fiches-activites.json` (fiches complétées)

Hors de claude.ai, elle attend un instantané des données dans `snap/` (non versionné ici) et propose « Copier » au lieu d'enregistrer.
