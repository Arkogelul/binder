# Binder

Suivi de collections de cartes — **hors-ligne d'abord**, pensé pour cocher/noter
sur le terrain (sous-sol de boutique, aucun réseau). Les données vivent sur le
téléphone (IndexedDB) et se synchronisent **automatiquement** sur GitHub dès
qu'il y a du réseau.

> Générique : une installation peut suivre **plusieurs collections**. La première
> livrée est un modèle *Dragon Ball Z — Super Battle* (checklist `data/cards.json`
> encore partielle, ~27 cartes de démonstration, à compléter avec les vraies
> Parts).

---

## Ce que ça fait

- **Collection** : choix de la collection en haut, puis liste filtrable (partie,
  rareté, manquantes / possédées / doublons / wishlist, recherche n° ou nom).
  Un tap `✓` = « je l'ai » ; `+ / −` pour les exemplaires. Barre d'avancement
  globale et par partie. Bouton **Ajouter une carte**.
- **Fiche carte** (tap sur une ligne) : possession, exemplaires, état
  (parfait / bon / mauvais), priorité wishlist, prix d'achat (¥ + € via un taux
  réglable), lieu d'achat (liste réutilisable), notes, **photo recto + verso**.
  Prise de vue avec **cadre-guide** et **détection automatique de la carte**
  (les 4 coins sont pré-placés, redressement en vraie perspective au format
  carte ; correction manuelle toujours possible). Aussi : coller depuis le
  presse-papier, ou choisir un fichier. Depuis la fiche : **Modifier** ou
  **Supprimer** la carte.
- **Manquantes** : la liste de courses, groupée par partie, triée par priorité.
  Bouton **Partager** (ou copie) pour la montrer au vendeur.
- **Doublons** : ce que tu as en trop.
- **Résumé** : avancement par partie / rareté, argent investi, dépenses par lieu.
- **Réglages** : taille du texte, gestion des collections, des parties et
  raretés de la collection active, des lieux, de la synchro GitHub, du taux ¥→€
  et sauvegarde locale `.json`.

Chaque variante (Regular / Prism / Special…) est une carte distincte : tu peux
avoir la regular et chercher la prism du même n°.

---

## Collections, parties, cartes

- **Collection** : un jeu complet à suivre (Super Battle, une autre série…).
  Réglages → *Collections* : créer / renommer / activer / supprimer. Le bouton
  *Importer le modèle « Super Battle »* (re)charge la checklist livrée sans
  toucher à ta progression existante.
- **Partie** (terme officiel *Carddass* : 弾 / *dan*, « Part ») : les installments
  d'une collection (Part 1 … Part 7, sets spéciaux…). Réglages →
  *Collection active* → *Parties*.
- **Rareté** : Regular, Prism, Special… éditable par collection.
- **Carte** : n°, nom, nom japonais, partie, rareté. Ajout via le bouton de la
  vue Collection ; modification / suppression depuis la fiche.

Renommer une partie ou une rareté met à jour toutes les cartes concernées.
Supprimer une carte efface aussi son état et ses photos.

---

## Hors-ligne

Après le **premier chargement avec réseau**, un *service worker* met l'app en
cache : elle s'ouvre ensuite sans connexion. Toutes les modifs sont écrites
immédiatement en local. La synchro GitHub part **toute seule** ~8 s après chaque
changement, à l'ouverture et au retour du réseau ; touche l'indicateur en haut à
droite pour forcer un envoi.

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

### 3. Dans l'app → Réglages → Synchronisation GitHub
- Propriétaire : ton pseudo GitHub
- Dépôt : `binder-collection`
- Fichier : `collection.json`
- Jeton : colle le `github_pat_…`

Le jeton reste **sur l'appareil** (IndexedDB). Il n'y a pas de serveur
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
| `data/cards.json` | **modèle Super Battle** (à compléter) |
| `assets/` | icônes |
| `assets/opencv/opencv.js` | OpenCV.js 4.9.0 (détection + redressement des cartes) ; ~10 Mo, téléchargé à la 1ʳᵉ photo puis gardé hors-ligne dans un cache dédié |

### Format synchronisé (`collection.json`)

```
{ version: 3, updatedAt, rateJpyEur, uiScale,
  places: [{ id, name }],
  activeCollection: "<id>",
  collections: {
    "<id>": {
      name, parts: [...], rarities: [...],
      cards: [{ id, part, no, name, nameJp, rarity }],
      items: { "<cardId>": { owned, qty, cond, wish, paid, where, notes } }
    }
  }
}
```

L'état (`items`) est indexé par `id` de carte, séparé de la checklist : tu peux
corriger / étoffer les cartes sans perdre ta progression. La fusion au moment de
la synchro donne la priorité aux modifications locales.
