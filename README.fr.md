# VisualSeed

**Une graine, une image.** Des images abstraites déterministes et libres de droits, en JavaScript pur, sans dépendance ni étape de build.

[🇬🇧 English version](README.md)

[![Licence : MIT](https://img.shields.io/badge/Licence-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/dmong-studio/visualseed/actions/workflows/ci.yml/badge.svg)](https://github.com/dmong-studio/visualseed/actions/workflows/ci.yml)

![Huit cartes de pochettes d'album, chacune avec un titre de playlist sous une image abstraite : Morning Pages, Side Project, Lo-fi Beats, Sunday Jazz, Moving Checklist, Coffee Shop, Chord Studies, Rain Sounds](docs/images/covers.webp)

_Chaque titre sert de graine : `pickGenerator` choisit l'une des 58 galeries, qui dessine la pochette. Aucun fichier image n'est stocké._

**[Démonstration en ligne](https://dmong-studio.github.io/visualseed/demo.html)** · [Galeries](https://dmong-studio.github.io/visualseed/) · [Labo](https://dmong-studio.github.io/visualseed/lab.html)

Donnez à VisualSeed un texte (un identifiant, un titre, une adresse, une date) et un générateur : il dessine une image. Le même texte redonne toujours la même image, sur n'importe quelle machine ; il n'y a rien à enregistrer ni à téléverser. Le dépôt contient 58 générateurs prêts à l'emploi, présentés chacun dans sa galerie, et un **Labo** pour créer de nouveaux générateurs sans écrire de code.

## Ce qu'on peut en faire

### Des pochettes par défaut

Une playlist, un projet, un carnet ou un profil reçoit sa pochette d'après son identifiant, sans fichier à téléverser ni à stocker : `pickGenerator(generators, item.id)` choisit le générateur, `renderGenerator(canvas, gen, item.id)` dessine l'image. Si vous ajoutez un générateur plus tard, seules quelques pochettes passent à ce générateur ; les autres ne changent pas.

### Les en-têtes d'un blog

![Six en-têtes d'articles, chacun avec son adresse et sa galerie : Forêt fractale pour la récursion, Réseau pour les bases de graphes, Topographie pour la descente de gradient, Ondes pour la boucle d'événements, Origami pour l'architecture en couches, Circuit pour le matériel](docs/images/blog.webp)

Chaque page a son en-tête : la graine est l'adresse de la page, donc l'en-tête reste le même d'une visite à l'autre. Le générateur est choisi d'après le sujet de l'article : une forêt fractale pour la récursion, un réseau pour les bases de graphes. L'image de partage 1200 × 630 (`og:image`) s'exporte depuis une galerie, ou se fabrique au moment du build avec le rendu SVG sous Node.

<details>
<summary>Table sujet → galerie de la démonstration</summary>

| Sujet | Galerie |
|---|---|
| récursion, arbres | Forêt fractale, Herbier |
| graphes, réseaux | Réseau, Constellation |
| optimisation, gradients | Topographie |
| asynchrone, événements, signaux | Ondes |
| couches, caches | Origami |
| données immuables, types | Cristaux |
| matériel, embarqué | Circuit |
| dépendances | Système solaire |
| symétrie, algorithmes | Kaléidoscope |
| historique, annulation, versions | Écho |
| concurrence, fusion de branches | Collision |
| flux, pipelines | Tunnel, Vortex |
| grilles, mise en page | Grille primaire, Mosaïque |
| traitement d'image | Newsprint, Trame et éclipse |
| son, musique | Partition, Ondes |
| aléatoire, probabilités | Confettis, Pointillisme |
| recherche de chemin | Labyrinthe |
| systèmes distribués | Archipel |

Un article dont le sujet n'est pas reconnu tire son en-tête dans une sélection de galeries sobres (Aurore polaire, Topographie, Horizon, Skyline, Aube cosmique, Éclipses, Karesansui, Arbre et lune, Synthwave, Forêt fractale).

</details>

### Une série cohérente

![Six pochettes carrées de podcast tirées de la galerie Skyline, palette Synthwave, rendu silhouette, graines episode-1 à episode-6](docs/images/series.webp)

On fixe la palette et le rendu ; la graine de chaque épisode fait varier le reste.

```js
const { doc } = resolveGenerator(gen, 'episode-12', { palette: 'synthwave', rendu: 'silhouette' });
```

Les noms d'axes et de valeurs sont les identifiants du générateur : on les trouve dans le code copié et sur la planche de contrôle (`tools/planche.html?gen=<id>`). Vous n'avez pas à les écrire vous-même : cliquez sur une image d'une galerie pour l'agrandir, puis sur « Copier le code » pour récupérer le code d'intégration JS de l'image.

### Créer un générateur sans coder

![Le Labo : les calques à gauche, l'image au centre avec la bande d'aperçu de l'axe dessous, les réglages du calque actif à droite, et le panneau Générateur dans la vue « Combinaison »](docs/images/lab.webp)

Le Labo permet de créer un générateur sans écrire de code. On construit une image calque par calque, on en fait un générateur, puis on lui ajoute des axes : recettes toutes prêtes (palettes, densité, disposition, origine…) ou variantes faites à la main. On compose ensuite la vitrine, on vérifie l'aperçu de la galerie, et on télécharge le JSON à remettre aux développeurs. Les étapes sont détaillées plus bas, dans « Créer une galerie depuis le Labo ».

## Démarrage rapide

Copiez le dépôt (ou seulement `js/` et les générateurs utilisés) dans un dossier `visualseed/` à côté de la page :

```html
<canvas id="cover" width="600" height="375"></canvas>
<script type="module">
  import { VisualSeed } from './visualseed/js/VisualSeed.js';
  import { resolveGenerator } from './visualseed/js/generator.js';

  const gen = await (await fetch('./visualseed/generators/skyline.json')).json();
  const seed = 'episode-12';
  const { doc } = resolveGenerator(gen, seed, { palette: 'synthwave' });
  VisualSeed.render(document.getElementById('cover'), seed, doc);
</script>
```

- La page doit être servie en HTTP (les modules ES ne se chargent pas en `file://`) ; n'importe quel serveur statique convient.
- Sans copie, jsDelivr sert le dépôt : remplacer `./visualseed/` par `https://cdn.jsdelivr.net/gh/dmong-studio/visualseed@1.0.0/`.
- Certains générateurs ont des textures : appeler d'abord `await VisualSeed.initTextures()` (`usesTextures(gen)` dit quand).
- Pour que la graine choisisse aussi le générateur : en charger plusieurs et appeler `pickGenerator(generators, graine)`.
- Le bouton « Copier le code » de l'agrandissement d'une galerie écrit cet extrait pour l'image affichée.

**PNG ou SVG, dans le navigateur ou sous Node.** `VisualSeed.renderSVG(graine, document, { width, height })` et `renderGeneratorSVG(gen, graine, axesImposés, options)` rendent la même image en SVG (une chaîne), sans canvas : ils marchent aussi sous Node, sans bibliothèque.

```js
import { readFile, writeFile } from 'node:fs/promises';
import { renderGeneratorSVG } from './visualseed/js/generator.js';

const gen = JSON.parse(await readFile('./visualseed/generators/skyline.json', 'utf8'));
const svg = renderGeneratorSVG(gen, '/blog/understanding-recursion', {}, { width: 1200, height: 630 });
await writeFile('header.svg', svg);
```

## Comment ça marche

![Deux bandes de six images Skyline. En haut : la graine skyline-1 en six palettes, seules les couleurs changent. En bas : les mêmes axes avec les graines a à f, la ville et le ciel changent, le style reste](docs/images/how-it-works.webp)

Avec la même graine, on obtient toujours la même image. Changer la valeur d'un axe ne modifie que ce que cet axe règle : dans la bande du haut, seules les couleurs changent.

Un **générateur** est un fichier JSON : une image de base faite de calques (formes, disposition, couleurs, modes de fusion, textures) et des **axes** de variation (palette, composition, densité, origine d'un effet…). Pour une graine donnée, chaque axe tire sa valeur dans son propre flux aléatoire : imposer un axe (`{ palette: 'nuit' }`) laisse tous les autres choix en place. Le moteur dessine ensuite le document obtenu avec son propre aléatoire déterministe : rien ne dépend de `Math.random` ni de l'heure.

## Stabilité des images

Un même document donne toujours la même image : chaque document indique la version du moteur qui le dessine (`engineVersion`, aujourd'hui `2`), si bien qu'un futur moteur s'ajoutera à celui-ci au lieu de changer les images existantes. Une option ajoutée au moteur n'agit que là où un document s'en sert. Une galerie peut changer d'une version mineure à l'autre, et chaque changement est noté dans le [CHANGELOG](CHANGELOG.md) (en anglais). Pour garder vos images, copiez dans votre projet les générateurs que vous utilisez, ou figez une version.

## Démarrer

```sh
npm start                # ou node tools/serve.mjs → http://localhost:8080  (PORT=… pour changer)
```

Le site n'a besoin d'aucune dépendance : `npm install` n'installe que l'outil de mise en forme (Prettier) et axe-core, qui sert aux tests d'accessibilité. Les pages chargent des modules ES ; il faut donc les servir en HTTP, et non les ouvrir en `file://`. N'importe quel serveur statique convient (`python -m http.server`, GitHub Pages, tout hébergement) : vous pouvez mettre le site en ligne tel quel et afficher les images sur vos propres pages. Seul `tools/serve.mjs`, le serveur de développement, permet au Labo de **publier** un générateur : il écrit alors les fichiers sur le disque, c'est pourquoi il n'écoute que sur 127.0.0.1. Ailleurs, « Publier » télécharge le JSON.

| Page | Rôle |
|---|---|
| `demo.html` | Démonstration : les cas d'usage ci-dessus, en direct (pochettes, en-têtes de blog, série, image du jour, comment ça marche), chacun avec son code |
| `index.html` | Galeries : la liste des générateurs, puis une page par générateur (`?gen=<id>`) ou pour le brouillon du Labo (`?draft`). Vitrine, anatomie axe par axe, exploration de graines, agrandissement (graine libre, export au format choisi en PNG ou en SVG, code de l'image à copier) |
| `lab.html` | Labo : édition complète (calques, textures) et panneau **Générateur** |
| `tools/couvertures.html` | Planche des vitrines : une ligne par galerie, pour comparer et élaguer (`?from=N`, `?only=id1,id2`) |
| `tools/planche.html?gen=<id>` | Planche de contrôle d'un générateur : validation détaillée, graine d'anatomie et nombre de graines réglables |
| `tools/palettes.html` | Nuancier des 42 palettes du moteur : nom affiché dans la langue de l'interface, et identifiant |

![Une page de galerie : le titre Fractal Forest, la description d'un paysage d'estampe, une pastille par axe, et la première image de la vitrine](docs/images/gallery.webp)

L'interface existe en **français** et en **anglais** (sélecteur FR / EN en haut de chaque page, choix enregistré dans le navigateur, sinon la langue du navigateur, sinon l'anglais). Le contenu d'un générateur (titre, description, noms d'axes et de valeurs, légendes) est écrit dans la langue de son auteur, indiquée par son champ `lang`. L'auteur peut en donner une traduction (fenêtre « Traductions » du Labo) ; un texte non traduit s'affiche dans sa langue d'origine, et la liste des galeries signale par une mention « FR » une galerie qui n'est pas entièrement traduite dans la langue de l'interface. Les valeurs d'un axe de palette s'affichent toujours avec le nom traduit des palettes. Les 58 galeries sont écrites en français et traduites en anglais (blocs `i18n`). Leurs identifiants (noms d'axes et de valeurs) restent en français. Les noms des paramètres (formes, dispositions, modes de rotation et de fusion, palettes, ancres d'origine, textures) sont traduits ; le JSON garde leurs identifiants.

## Les galeries

Les générateurs sont dans `generators/`, et la liste affichée vient de `generators/index.json`. Ils se répartissent en trois familles :

- **les premières galeries** : Manifesto (affiche Bauhaus), Newsprint (trame d'imprimerie), Toile onirique, ainsi qu'Abstract disco ;
- **une série thématique** : Constellation, Herbier, Forêt fractale (paysage d'estampe), Partition, Mosaïque, Ondes, Rayons, Topographie, Lanternes, Circuit, Néon…
- **une série « deux effets »**, où chaque effet occupe son calque et son origine, déplaçable par un axe : Sonar (reflet d'objectif), Vortex (tunnel), Trame et éclipse, Collision (deux galaxies), Skyline, Karesansui, Synthwave, Kaléidoscope, Écho…

Pour **retirer** une galerie, supprimer son identifiant de `generators/index.json`, puis son fichier. `tools/couvertures.html` aide à choisir.

Cliquer sur une image d'une galerie l'agrandit. Le champ « Graine » accepte tout texte (un titre, une adresse comme `/blog/understanding-recursion`, une date) : l'image est redessinée, avec les axes tirés de cette graine (ceux de l'image cliquée tant que la graine est la sienne). Le menu « Format » propose 16:10 (1200×750), partage (1200×630), carré (3000×3000), bureau (3840×2160), téléphone (1170×2532), A4 à 300 dpi en paysage et en portrait, ou une taille sur mesure jusqu'à 8000 pixels ; l'aperçu prend les proportions du format. L'image s'exporte en PNG ou en SVG (pour une galerie à texture, la case « Inclure les textures » ; décochée, le SVG est entièrement vectoriel). Le nom du fichier reprend la galerie, la graine et la taille (`skyline-blog-understanding-recursion-1200x630.png`). « Copier le code » donne une douzaine de lignes qui reproduisent l'image affichée dans une page (graine, axes imposés, taille, textures si besoin) ; « Ouvrir dans le Labo » repart de cette image précise. Si le navigateur refuse le presse-papiers (page hors HTTPS, par exemple), le code s'affiche sous l'image, sélectionné.

![L'agrandissement d'une image d'Origami, format A4 paysage à 300 dpi, SVG choisi, avec les boutons « Télécharger SVG », « Copier le code » et « Ouvrir dans le Labo »](docs/images/export.webp)

## Créer une galerie depuis le Labo

Le Labo est pensé pour un écran d'ordinateur. Sous 1 000 pixels de large, ses zones s'empilent (calques et générateur, image, réglages) et la page défile ; une barre en bas de l'écran (Calques · Image · Réglages) mène à chaque zone. Sur un écran tactile ou étroit, boutons et champs font au moins 44 pixels de haut.

1. **Ébaucher.** Construire une image dans le Labo (calques, palette, disposition…).
2. **Démarrer.** Panneau *Générateur* → « Démarrer depuis l'image actuelle ». Le bandeau au-dessus de l'image indique *Base* : tout réglage modifie toutes les images.
3. **Axes prêts à l'emploi** (le plus simple pour commencer). Choisir une recette (palettes : toutes, sombres ou claires ; densité, disposition, inclinaison, origine, respiration, texture du fond ; ou, pour un calque, présence, mode de fusion, opacité), puis « + Ajouter cet axe ». Toutes les valeurs sont créées d'un coup ; chacune reste modifiable en cliquant dessus.
4. **Axe à variantes sur mesure** (ambiance, composition…). Nommer l'axe → « + Variantes ». Pour chaque valeur : saisir son nom → « + Ajouter la valeur ». La valeur est créée à partir de l'image affichée (la base, ou la valeur ouverte du même axe, ce qui permet de dupliquer) et s'ouvre aussitôt : le bandeau indique *Axe = valeur*. **Régler ensuite l'image dans le Labo** : seuls les écarts avec la base sont enregistrés, pour cette valeur uniquement. La mention « identique à la base » disparaît dès le premier réglage. Cliquer sur une valeur la rouvre ; « Éditer la base » y revient. Le poids règle la fréquence de la valeur.
5. **Axe continu** (densité, rotation, opacité d'un calque…). « + Continu », puis choisir le calque, le champ, min/max/pas. Dans la galerie, la valeur est tirée dans la plage pour chaque image.
6. **Vitrine.** Cliquer sur « Combinaison » : un menu par axe permet de choisir une valeur, ou de la laisser tirée par la graine, et l'image est exactement celle que la galerie dessinera. Avec une graine et une combinaison réussies, « + Ajouter l'image actuelle », puis une légende. Cliquer sur la graine d'une image de la vitrine la rouvre ; « Remplacer l'image n » la remplace par l'image affichée, en gardant sa légende et ses traductions.
7. **Vérifier.** La bande **Aperçu de l'axe**, sous l'image, montre en direct toutes les valeurs de l'axe en cours d'édition. « Aperçu de la galerie » ouvre la vraie page avec le brouillon ; « Planche de contrôle » donne la vue détaillée. Chaque ligne d'anatomie doit montrer un changement net, et seulement celui-là.
8. **Publier.** « Publier » valide puis écrit `generators/<id>.json` et `generators/index.json` (serveur `tools/serve.mjs`). Une fenêtre donne l'issue : les points à corriger, le chemin du fichier publié avec un lien vers la galerie, ou le refus du serveur. Sans ce serveur (autre serveur statique, GitHub Pages), le JSON est téléchargé (la fenêtre donne son nom) : le placer dans `generators/` et ajouter son identifiant à l'index. Penser à remplacer l'identifiant par défaut (`mon-generateur`, ou `my-generator` si le Labo est en anglais).

Bon à savoir :

- **Disposition du Labo** : à gauche les calques puis le générateur (ses actions restent en bas de la colonne), au centre l'image, qui remplit sa zone, à droite les réglages du calque actif. Les poignées entre les zones règlent la largeur des colonnes (souris ou flèches du clavier ; double clic : largeur par défaut) ; chaque section se replie par son titre. Le navigateur retient ces choix. Au-dessus de l'image : « Annuler » et « Rétablir », graine, « Nouvelle graine », taille de l'image et « Exporter ».
- **Annuler / Rétablir** : boutons à flèche au début de la barre d'outils, ou Ctrl+Z (annuler), Ctrl+Y et Ctrl+Maj+Z (rétablir), ⌘ au lieu de Ctrl sur Mac. Un seul historique pour l'image et le générateur : réglages, calques ajoutés, supprimés ou déplacés, import d'un JSON, graine, taille, nom du document, axes, valeurs, vitrine, textes et traductions ; 100 retouches au plus. Un curseur que l'on fait glisser ou une saisie dans un champ comptent pour une seule retouche. Changer de calque actif, de valeur ouverte ou de menu de la combinaison n'est pas une retouche, mais annuler ramène au calque et à la valeur où la retouche a été faite. Dans un champ de saisie, Ctrl+Z annule la frappe (comportement du navigateur). Ouvrir ou fermer un générateur vide l'historique ; la disposition (colonnes, sections, onglet), la langue et les réglages d'export ne s'annulent pas.
- **Exporter l'image** : l'image affichée (la base, la valeur en cours d'édition ou la combinaison), avec la graine courante, à la taille du Labo ou dans un des formats de l'agrandissement des galeries (ou sur mesure), en PNG ou en SVG (textures au choix). Un aperçu montre la composition dans le format choisi. Le fichier reprend l'identifiant du générateur (ou le nom du document), la graine et la taille.
- **Vue « Combinaison »** : la base et chaque valeur s'éditent une à une (chaque réglage est enregistré pour la valeur ouverte seulement) ; la vue « Combinaison » montre plusieurs axes à la fois, tels que la galerie les dessine. Un menu par axe : une valeur, ou « Tirée par la graine (spirale) », la valeur que tire la graine en cours. Une autre graine redessine la combinaison. Dans cette vue, rien ne se retouche : les réglages du calque, les boutons des calques et l'import d'un JSON sont désactivés (on peut encore choisir le calque actif pour lire ses réglages) ; pour retoucher, ouvrir une valeur ou la base. En revenant à la vue, la dernière combinaison est reprise, avec la valeur qu'on vient d'éditer. Une valeur créée depuis la vue part de la base.
- **Aperçu de l'axe** : onglet sous l'image ; base et chaque valeur, avec la graine courante. Un clic ouvre la valeur (axe à variantes) ou l'affiche dans l'image principale (axe continu). Dans la vue « Combinaison », chaque vignette garde les autres axes de la combinaison, la première est « tirée par la graine », et un clic choisit la valeur sans quitter la vue. Le menu permet de regarder un autre axe. L'onglet « JSON » montre le document (Copier, Télécharger), son nom et l'import d'un JSON ; « Masquer » replie le panneau sous l'image.
- **Palette** : choisir une palette efface les couleurs explicites (fond, accent, avant-plan), qui l'emporteraient sinon sur elle.
- **Traits et contours** : section après « Styles de rendu », en quatre groupes. *Traits* : épaisseur, pointillés (`[8, 4]` : longueurs trait, espace…), bout des traits. *Contour* : couleur (celle de la forme par défaut, un rôle de la palette ou une couleur choisie) et nuance (−0,4 = 40 % vers le noir). *Ombre* : couleur (noir à 50 % par défaut, couleur de la forme pour une lueur, ou une couleur choisie), décalage (0 = lueur), flou, et la case « Contour sans ombre (formes remplies) » : seul le remplissage projette l'ombre, la forme ne paraît plus creusée. *Aplat du calque* : couleur, et le résumé du dégradé du calque s'il en a un (le dégradé se règle dans l'onglet JSON). La section « Disposition » a en plus « Grille flottante » (grisée hors des grilles), et chaque carte de forme une « Variation (0 à 1) », sauf les courbes, blobs, arbres, spirales et orbites, qui l'ignorent. Un champ vide n'écrit rien : la valeur par défaut, affichée en grisé, s'applique. Effacer un champ, ou choisir l'entrée « par défaut » d'un menu, retire l'option du calque. Chaque curseur est suivi d'un champ qui accepte aussi les valeurs hors du curseur (épaisseur 34). Une couleur choisie s'écrit avec le sélecteur ou en code (`#7c6cff`, `#7c6cff80`, `rgb()`, `hsl()`). Une saisie illisible est signalée sous le champ quand on le quitte ; le calque garde la valeur d'avant. Une valeur écrite dans le JSON que le champ ne peut pas montrer (plage `{ min, max }`, choix pondéré, décalage `{ x, y }`) est affichée de façon approchée, avec la mention « Valeur variable, conservée tant que vous ne changez pas ce champ ».
- **Langue** : « Démarrer depuis l'image actuelle » écrit dans `lang` la langue de l'interface, celle dans laquelle on va nommer le générateur, ses axes et ses valeurs. Ce que le Labo écrit lui-même (titre par défaut, noms d'axes et de valeurs des recettes, identifiants de calques `fond`, `calque-2` ou `background`, `layer-2`) prend la langue de l'interface au moment de sa création, puis ne change plus : changer de langue ne modifie ni le brouillon ni l'image.
- **Traductions** : le bouton « Traductions EN · n/m » (n textes traduits sur m) ouvre un tableau original / traduction : titre, description, nom et description de chaque axe, noms des valeurs, légendes de la vitrine. Chaque saisie est écrite aussitôt dans le brouillon ; une traduction laissée vide n'est pas enregistrée. Les valeurs d'un axe de palette n'y figurent pas (les noms des palettes sont déjà traduits), ni les valeurs numériques. Les champs du panneau gardent les originaux ; le bandeau, le statut, l'aperçu de l'axe et la galerie montrent la traduction quand l'interface est dans sa langue. Supprimer une valeur supprime sa traduction.
- **Brouillon** : il est gardé dans le navigateur (un seul à la fois) ; « Reprendre le brouillon » le rouvre. « Fermer » demande confirmation, car l'historique Annuler / Rétablir est vidé ; le brouillon, lui, reste. Si le brouillon a des retouches, « Démarrer depuis l'image actuelle » et l'ouverture d'une galerie publiée (menu « Ouvrir », `lab.html?generator=<id>`) demandent avant de le remplacer ; un brouillon ouvert puis laissé tel quel est remplacé sans question. Un brouillon de plus de 2 Mo, illisible, mal formé ou au-delà des plafonds de coût (voir [SECURITY.md](SECURITY.md)) n'est pas ouvert : une fenêtre « Brouillon refusé » en donne la raison, et le brouillon reste dans le navigateur. Le *mode libre* permet d'essayer des choses sans rien enregistrer.
- **Messages** : une erreur de saisie (JSON illisible, document refusé parce qu'il dépasse 2 Mo ou un plafond de coût, valeur qui existe déjà ou nom réservé, recette « Un calque » posée sur la base, galerie introuvable) s'affiche sous son champ et s'efface quand on le corrige. Supprimer un axe ne demande pas de confirmation : la mention « Axe « X » supprimé » rappelle que Ctrl+Z le rétablit. Une image ne dessine pas plus de 20 000 formes, tous calques confondus : au-delà, une note sous l'image (« Image plafonnée : 30 000 formes demandées, 20 000 dessinées… ») le signale. Les messages d'état (JSON copié, image de vitrine ajoutée, remplacée ou retirée, axe supprimé, résultat de la validation quand il change, générateur fermé) sont annoncés aux lecteurs d'écran.
- **Calque présent dans certaines variantes seulement** : le créer dans la base avec une présence de 0, puis l'activer (présence 100) dans la variante.
- **Ordre des calques** : « Monter » et « Descendre » déplacent le calque actif dans la pile. La liste montre le dessus de l'image en haut ; le calque de base reste en bas, car il peint le fond. Un calque déplacé garde ses formes : sa graine dérive de son identifiant, pas de sa position. En mode Générateur, l'ordre se règle dans la base : sur une valeur d'axe et dans la vue « Combinaison », les deux boutons sont désactivés.
- **Générateurs publiés** : ils s'ouvrent aussi dans le Labo (`lab.html?generator=<id>` ou « Modifier dans le Labo » depuis la galerie), convertis au format « base + variantes ». Le rendu est identique, ce que vérifient les tests.

## Le moteur

Si un document n'a pas de champ `engineVersion` (voir « Stabilité des images »), c'est la version courante du moteur qui le dessine ; les générateurs et les exports du Labo l'écrivent toujours. Une option ajoutée au moteur sans changer de version (pointillés, contour, dégradé, lueur, grilles) n'agit que si elle est renseignée : les documents qui ne s'en servent pas se dessinent exactement comme avant.

Ce qu'apporte le moteur, et dont les galeries se servent :

- **des tirages indépendants** par option et par attribut de forme : changer une couleur ne déplace rien ;
- **des choix partout** : listes, pondérations, plages `{ min, max, step }` ;
- **42 palettes nommées**, 21 sombres et 21 claires, et **30 textures** procédurales ;
- **des calques composés** comme dans un logiciel de dessin, avec opacité, mode de fusion, présence probabiliste et `layerFill` ;
- **`seedFrom`** : un calque reprend les formes exactes d'un autre (halo lumineux, ombre portée, défaut de repérage, contours emboîtés) ;
- **`layoutTransform`** : origine, rotation et échelle de la disposition, **par calque**. Avec une échelle de 0, toutes les formes d'un calque partent d'un même point : c'est ainsi qu'on obtient des rayons, des ondes ou des cibles. Avec une origine différente pour chaque calque, on combine plusieurs foyers ;
- **`sizeField`** : la taille des formes suit un dégradé, un halo ou un nuage (trames, perspective) ;
- **des grilles** orthogonale, souple, en quinconce et hexagonale, flottantes avec `gridJitter`, et des dimensions fixes avec `jitter: 0` (lignes d'une longueur donnée, rangées de points régulières) ;
- **des traits en pointillés** (`lineDash`, `lineCap`) et **un contour d'une autre couleur** que la forme (`outlineColor`, `outlineShade`), dessiné avec chaque forme, avec ou sans ombre propre (`outlineShadow: false` : seul le remplissage projette l'ombre) ;
- **`layerGradient`** : un dégradé linéaire ou radial sur tout le calque, centré au besoin sur l'origine de la disposition (ciel, halo) ;
- **des ombres et des lueurs** réglables (`shadowOffset`, `shadowBlur`, `shadowColor: "fill"` pour la couleur de chaque forme) ;
- **des dimensions proportionnelles** au canvas, avec 600×375 comme référence.

**Hors navigateur.** Le moteur crée ses canvas de travail, ceux des calques comme les 30 motifs des textures, avec `VisualSeed.createCanvas` : par défaut un `OffscreenCanvas`, ce qui permet de dessiner dans un Web Worker, textures comprises. Sous Node, il suffit de fournir une fabrique de canvas (par exemple `@napi-rs/canvas`) avant `VisualSeed.initTextures()` ; aucune dépendance n'est ajoutée au projet.

**Export SVG.** `VisualSeed.renderSVG(graine, document, { width, height })` rend la même image en SVG (une chaîne), sans créer de canvas : il marche aussi sous Node, sans bibliothèque. Les formes sont celles du PNG ; chaque calque est un groupe nommé par son identifiant, avec son opacité et son mode de fusion (Inkscape l'ouvre comme un calque). `renderGeneratorSVG(gen, graine, axesImposés, options)` fait de même pour un générateur. Les 58 galeries sont reproduites : textures (motifs PNG dans le fichier, ou écartées avec `textures: false`), ombres et lueurs, modes « Masque d'écrêtage » et « Derrière » (Origami), mode additif (Sonar : exact dans les navigateurs, `screen` dans Inkscape et VectorCraft). Détails, logiciels vérifiés, poids et fidélité mesurés : [visualseed-generator-guide.md](visualseed-generator-guide.md), « Export SVG ».

**Choisir un générateur d'après la graine.** `pickGenerator(generators, graine)` (`js/generator.js`) donne une image à chaque élément d'une liste sans fixer le générateur : chaque générateur reçoit un score tiré de la graine et de son identifiant, le plus fort l'emporte. Ajouter ou retirer un générateur ne change que les images qu'il gagne ou qu'il perd.

Toutes les options sont décrites dans [visualseed-generator-guide.md](visualseed-generator-guide.md), avec l'usage des générateurs dans une page.

## Format des générateurs

Deux façons de relier un axe aux calques, combinables :

- **par le Labo** : `patches` (écarts avec la base, par valeur et par calque ; `null` supprime une option) et `targets` (champ écrit par un axe continu) ;
- **à la main** : placeholders `{ "$axis": "nom" }`, `{ "$axis": "nom", "map": {…}, "default": … }`, ou `{ "$axis": "nom", "from": "palettes", "field": "accent" }` avec des tables partagées dans `defs`.

Une forme citée dans `shapes` est active sans qu'il faille écrire `enabled: true`. Le champ `lang` (`"fr"` ou `"en"`) est obligatoire : c'est la langue des textes de l'auteur. Un axe dont toutes les valeurs sont des palettes du moteur, et qui règle réellement l'option `palette`, affiche le nom traduit des palettes ; les autres valeurs restent telles qu'écrites, sauf traduction.

**Traductions** : des blocs facultatifs `"i18n": { "en": { … } }` à côté des textes, dans l'autre langue que `lang`. À la racine : `title`, `description` ; dans un axe : `label`, `description`, `values` (nom affiché de chaque valeur, la clé restant l'identifiant) ; dans une image de la vitrine : `caption`. Exemple, dans un axe :

```json
"poussiere": {
  "label": "Poussière",
  "values": { "aucune": 25, "legere": 45, "dense": 30 },
  "i18n": { "en": { "label": "Dust", "values": { "aucune": "none", "legere": "light" } } }
}
```

Ici « dense », non traduit, s'affiche tel quel. Le validateur signale les traductions orphelines : langue inconnue, bloc dans la langue même du générateur, champ inconnu, valeur qui n'existe pas, traduction d'un texte vide. La conversion au format du Labo conserve les traductions.

Le format détaillé est décrit en tête de [js/generator.js](js/generator.js), et `node --test` vérifie que tous les générateurs publiés sont valides.

## Code

- `js/VisualSeed.js` : façade publique (`render`, `renderSVG`, `draw`, `drawLayers`, référentiels : formes, dispositions, fusions, palettes).
- `js/engine/v2.js` : moteur et palettes.
- `js/engine/svg.js` : rendu SVG (un contexte 2D qui écrit du SVG au lieu de peindre ; le moteur dessine comme pour un PNG).
- `js/engine/png.js` : encodeur PNG en JavaScript, sans canvas (motifs de texture dans le SVG).
- `js/engine/rng.js` : aléatoire déterministe et résolution des choix.
- `js/generator.js` : générateurs (résolution des axes, patches, conversion, validation, textes de l'auteur et leurs traductions : `generatorText` ; choix d'un générateur d'après la graine : `pickGenerator` ; `usesTextures` ; `renderGeneratorSVG`).
- `js/generator-view.js` : affichage commun à la galerie et aux planches, code d'une image (`imageSnippet`).
- `js/demo.js` : contenu et extraits de code de la page de démonstration.
- `js/i18n.js`, `js/locales/fr.js`, `js/locales/en.js` : langue de l'interface (attributs `data-i18n` dans le HTML, `t(clé, params)` en JS, repli sur l'anglais), noms affichés des palettes et des paramètres, textes du Labo, messages du validateur et du serveur. Se charge aussi sous Node.
- `js/lab.js`, `js/lab-generator.js`, `js/lab-axis-preview.js` : le Labo, son panneau Générateur et la bande d'aperçu de l'axe ; `js/lab-layout.js` (trois zones, poignées, sections, onglets), `js/lab-export.js` (export de l'image), `js/lab-history.js` (Annuler / Rétablir), `js/lab-combination.js` (vue « Combinaison »), `js/lab-dialog.js` (fenêtres et annonces), `js/lab-strokes.js` (« Traits et contours »).
- `js/TextureEngine.js` : textures procédurales (canvas créés par `VisualSeed.createCanvas` ; `pixels(clé)` recalcule un motif sans canvas pour le SVG).
- `tools/serve.mjs` : serveur local avec publication ; il répond dans la langue que le Labo lui envoie (en-tête `Accept-Language`).
- `assets/` : polices (Inter, Outfit, JetBrains Mono, licence SIL OFL 1.1) et favicon, hébergés dans le dépôt : les pages ne chargent rien depuis un autre site.

## Tests

```sh
npm test                 # node --test : moteur, générateurs, conversion, langues, traductions d'auteur, serveur, textures hors navigateur, pickGenerator, code d'une image, page de démonstration, chemins du site statique, rendu SVG (XML bien formé et rien de manquant pour les 58 galeries, calques comparés au canvas, textures, ombres, masques), encodeur PNG (Node 22+), une dizaine de secondes
npm run test:browser     # Labo (dont Annuler / Rétablir), panneau Générateur et fenêtre Traductions, galeries (dont l'affichage à 390 px, « Copier le code », dont l'extrait est exécuté et comparé à l'image au pixel près, et l'agrandissement : graine tapée, chaque format en PNG et en SVG, textures, taille sur mesure), page de démonstration (aucune image vide, champs, anglais, 390 px), textures dans un Web Worker, fidélité du SVG au canvas (58 galeries, textures comprises), planches, passage en anglais (galeries traduites ou non, Labo), étiquettes des champs, dans Chrome/Edge headless (~3 min ; CHROME_PATH si besoin)
npm run format:check     # mise en forme du code (Prettier, après npm install) ; npm run format corrige
```

`npm run test:browser` passe aussi [axe-core](https://github.com/dequelabs/axe-core) sur la liste des galeries, une galerie, l'agrandissement, la démonstration et le Labo (fenêtres comprises, et à 700 et 390 pixels de large), et vérifie le lien d'évitement, la navigation au clavier et le retour du focus (`tests/browser/a11y.test.html`).

Les tests navigateur rendent la planche de **chaque** galerie et vérifient qu'aucune image n'est vide : une galerie ajoutée est donc testée automatiquement. Le validateur des générateurs refuse les noms inconnus (formes, dispositions, modes de rotation et de fusion, palettes, ancres) et les valeurs mal formées des options de trait, de contour, d'ombre, de dégradé et de grille (`lineDash`, `lineCap`, `outlineColor`, `outlineShade`, `shadowColor`, `shadowOffset`, `shadowBlur`, `layerGradient`, `gridJitter`, `outlineShadow`).

## Accessibilité

L'accessibilité a été prise en compte pendant le développement, avec le [RGAA 4.1.2](https://accessibilite.numerique.gouv.fr/) (WCAG 2.1) comme repère. Ce n'est pas un audit officiel, et le site ne revendique aucun niveau de conformité. Ce qui est en place : lien « Aller au contenu » en tête de chaque page, même navigation sur les trois pages, images à agrandir sous forme de boutons, focus rendu après chaque fenêtre, contrastes des champs, langue de chaque texte de l'auteur.

L'accessibilité continuera d'être améliorée au fil des versions ; vos retours y aideront.

Limites connues :

- le Labo est pensé pour un écran d'ordinateur ; sous 1 000 pixels de large, ses zones s'empilent ;
- l'alternative d'une image est écrite dans la langue de l'interface : une graine ou un nom dans une autre langue y est lu avec la prononciation de l'interface ;
- le site a été essayé avec le lecteur d'écran NVDA par son auteur seulement, pas encore par des personnes qui s'en servent au quotidien ;
- les pages d'outils (`tools/planche.html`, `tools/couvertures.html`, `tools/palettes.html`) sont des outils d'auteur, qui n'ont pas été vérifiés.

Pour signaler un problème d'accessibilité, ouvrez une issue en précisant la page, le navigateur et, le cas échéant, l'aide technique utilisée.

## Contribuer, sécurité

Les signalements de bogues et les idées de galeries sont les bienvenus : voir [CONTRIBUTING.md](CONTRIBUTING.md) (en anglais). Les pull requests de code ne sont pas acceptées pour l'instant ; le fichier explique pourquoi. Pour signaler une faille sans la rendre publique : [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE) © 2026 dmong-studio. Les polices de `assets/fonts/` (Inter, Outfit, JetBrains Mono) sont sous SIL Open Font License 1.1. Les images que vous créez avec VisualSeed vous appartiennent.
