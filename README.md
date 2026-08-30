# Binder

Suivi de collection de cartes — **hors-ligne d'abord**, pensé pour cocher/noter
sur le terrain (sous-sol de boutique, aucun réseau). Les données vivent sur le
téléphone (IndexedDB) et se synchronisent sur GitHub dès qu'il y a du réseau.

> **v1 — premier jet.** La checklist (`data/cards.json`) est **factice** :
> ~27 cartes Dragon Ball Z *Super Battle* pour montrer le fonctionnement.
> À remplacer par la vraie liste (Parts 1–7).

---

## Ce que ça fait

- **Collection** : liste filtrable (partie, rareté, manquantes / possédées /
  doublons / wishlist, recherche n° ou nom). Un tap `✓` = « je l'ai » ;
  `+ / −` pour les exemplaires. Barre d'avancement globale et par partie.
- **Fiche carte** (tap sur une ligne) : état (NM/EX/GD/PL), priorité wishlist,
  prix cible et prix payé (¥ + € via un taux réglable), date et lieu d'achat,
  notes, **photo recto + verso** (appareil photo direct sur mobile).
- **Manquantes** : la liste de courses, groupée par partie, triée par priorité.
  Bouton **Partager** (ou copie) pour la montrer au vendeur.
- **Doublons** : ce que tu as en trop.
- **Résumé** : avancement par partie / rareté, argent investi, budget restant
  (somme des prix cibles des cartes manquantes).

Chaque variante (Regular / Prism / Special) est une entrée distincte : tu peux
avoir la regular et chercher la prism du même n°.

---

## Hors-ligne

Après le **premier chargement avec réseau**, un *service worker* met l'app en
cache : elle s'ouvre ensuite sans connexion. Toutes les modifs sont écrites
immédiatement en local. La synchro GitHub se fait au retour du réseau, à
l'ouverture, ~8 s après une modif, ou via le bouton en haut à droite.

**Sauvegarde manuelle** (filet de sécurité) : Réglages → *Exporter (.json)*.
En voyage, exporte de temps en temps et mets le fichier à l'abri.

---

## Mise en route

### 1. Dépôt de données (privé)
Crée un dépôt GitHub **privé**, p. ex. `binder-collection`, vide.

### 2. Jeton
GitHub → Settings → Developer settings → **Fine-grained tokens** → *Generate* :
- *Repository access* : **Only select repositories** → `binder-collection`
- *Permissions* → **Contents : Read and write**
- Expiration : 90 jours (à renouveler)

### 3. Dans l'app → Réglages
- Propriétaire : ton pseudo GitHub
- Dépôt : `binder-collection`
- Fichier : `collection.json`
- Jeton : colle le `github_pat_…`

Le jeton reste **sur l'appareil** (stockage local). Il n'y a pas de serveur
intermédiaire : l'app parle directement à l'API GitHub (le fichier
`collection.json` est créé au premier envoi).

### 4. Installer comme app
Ouvre l'URL GitHub Pages dans Chrome → menu → **Ajouter à l'écran d'accueil**.

---

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | interface + styles (palette de la charte commune) |
| `app.js` | toute la logique (état, IndexedDB, rendu, synchro) |
| `sw.js` | service worker (ouverture hors-ligne) |
| `manifest.webmanifest` | métadonnées PWA |
| `data/cards.json` | **la checklist** (à compléter) |
| `assets/` | icônes |

### Mettre à jour la checklist sans perdre ta progression
Ton état est stocké **à part** (clé = `id` de la carte). Tu peux corriger /
étoffer `data/cards.json` : les nouvelles cartes apparaissent « manquantes »,
le reste est préservé. Bouton *Recharger la checklist* dans Réglages.
