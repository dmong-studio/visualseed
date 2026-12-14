# Guide d'utilisation : VisualSeed.js

`VisualSeed.js` génère des visuels abstraits et déterministes en JavaScript pur, sans dépendance : vignettes, couvertures, arrière-plans. Une même graine (seed) et les mêmes options produisent toujours la même image.

## 1. Intégration de base

Il faut un élément `<canvas>` et un appel à `VisualSeed.render`.

```html
<canvas id="my-thumbnail" width="600" height="375"></canvas>
```

```javascript
import { VisualSeed } from './js/VisualSeed.js';

const canvas = document.getElementById('my-thumbnail');
VisualSeed.render(canvas, 'graphe-exemple-01', { engineVersion: 2 });
```

**Résultat** : le canvas affiche un visuel propre à la graine « graphe-exemple-01 ». Après un rechargement de la page, l'image est identique.

`engineVersion` est facultatif (la version courante s'applique), mais l'écrire garantit qu'un futur moteur ne changera pas l'image. Les textures (`bgTexture`, `texture`) demandent un appel préalable à `await VisualSeed.initTextures()`.

Les dimensions des formes sont proportionnelles au canvas (référence : 600×375) : une même image garde ses proportions à toutes les tailles.

### Hors navigateur

Le moteur crée ses canvas de travail, ceux des calques comme les 30 motifs des textures, avec `VisualSeed.createCanvas`. Par défaut, c'est un `OffscreenCanvas` : le rendu fonctionne aussi dans un Web Worker, textures comprises. Sous Node, fournissez une fabrique de canvas, par exemple celle de la bibliothèque `@napi-rs/canvas`, **avant** `initTextures`, qui prépare les motifs avec elle :

```javascript
import { createCanvas } from '@napi-rs/canvas';
import { VisualSeed } from './js/VisualSeed.js';

VisualSeed.createCanvas = (width, height) => createCanvas(width, height);
await VisualSeed.initTextures();

const canvas = createCanvas(1200, 630);
VisualSeed.render(canvas, 'ma-graine', { engineVersion: 2, bgTexture: { type: 'paper' } });
const png = canvas.toBuffer('image/png');
```

Sans `createImageBitmap` (cas de Node), chaque motif reste un canvas, que `createPattern` accepte. D'une bibliothèque à l'autre, les pixels peuvent différer un peu de ceux d'un navigateur (anticrénelage, flou des ombres) ; la composition reste la même.

### Export SVG

`VisualSeed.renderSVG(graine, document, options)` rend la même image que `render`, en SVG : une chaîne de caractères, à enregistrer dans un fichier `.svg` ou à poser dans une page. Aucun canvas n'est créé : la fonction marche aussi sous Node, sans bibliothèque.

```javascript
import { VisualSeed } from './js/VisualSeed.js';
import { renderGeneratorSVG } from './js/generator.js';

const svg = VisualSeed.renderSVG('ma-graine', { engineVersion: 2 }, { width: 1200, height: 630 });

// Image d'un générateur : graine, axes imposés, options
const gen = await (await fetch('./generators/skyline.json')).json();
const cover = renderGeneratorSVG(gen, 'episode-12', { palette: 'synthwave' }, { title: 'Épisode 12' });
```

Options :

- `width`, `height` : taille de l'image, 1200×750 par défaut. Comme pour un canvas, les formes sont proportionnelles à cette taille : le SVG a la composition du PNG de mêmes dimensions.
- `title` : ajoute un élément `<title>` et `role="img"`, pour une image posée dans une page (le titre sert d'alternative).
- `textures` : `true` par défaut : les textures chargées par `initTextures` sont écrites dans le fichier, en images PNG. `false` les écarte : le fichier est alors entièrement vectoriel, sans grain. Sans `initTextures`, il n'y a de textures ni dans le PNG ni dans le SVG.

Le fichier contient :

- les formes du PNG, aux mêmes coordonnées (arrondies au centième de pixel) : cercles (`<circle>`), rectangles (`<rect>`, avec `transform="rotate(…)"` s'ils sont tournés), traits (`<line>`, `<polyline>`), polygones (`<polygon>`), courbes (`<path>`). Une forme remplie puis entourée est un seul élément ;
- les couleurs en `#rrggbb`, la transparence dans `fill-opacity` et `stroke-opacity` ;
- un groupe `<g>` par calque, nommé par l'identifiant du calque, avec son opacité (`opacity`) et son mode de fusion (`mix-blend-mode`). Inkscape l'ouvre comme un calque nommé (attributs `inkscape:groupmode` et `inkscape:label`, ignorés ailleurs) ;
- les pointillés (`stroke-dasharray`, `stroke-linecap`) et les dégradés de calque (`<linearGradient>`, `<radialGradient>` dans `<defs>`) ;
- les textures : chaque motif utilisé (256×256 pixels) est une image PNG placée une seule fois dans un `<pattern>` ; une forme tournée reçoit un motif dérivé (`patternTransform`) qui reprend la même image. Le PNG est encodé par VisualSeed (`js/engine/png.js`), sans canvas : le fichier est le même dans un navigateur, un Web Worker et sous Node ;
- les ombres et les lueurs : un filtre par réglage (flou de la forme, décalage, couleur), écrit en primitives SVG 1.1 (`feGaussianBlur`, `feOffset`, `feFlood`, `feComposite`, `feMerge`), que lisent aussi Inkscape et VectorCraft ;
- le mode « Masque d'écrêtage » (`source-atop`, galerie *Origami*) : le calque est masqué par une copie blanche de ce qui est déjà posé (masque de luminance, ombres comprises) ; le mode « Derrière » (`destination-over`) : le calque est placé avant ce qui est déjà posé ;
- le mode additif (`lighter`, galerie *Sonar*) : classe `vs-lighter` et une feuille de style qui écrit `mix-blend-mode: screen`, puis `plus-lighter` là où il est lu (`@supports`). Les navigateurs appliquent `plus-lighter`, exact ; Inkscape et VectorCraft appliquent `screen` (couleurs un peu plus ternes).

Les identifiants des définitions commencent par une empreinte du contenu : deux images différentes posées dans une même page ne se mélangent pas leurs dégradés, motifs, filtres ou masques.

Logiciels (vérifiés le 22 octobre 2026 sur Skyline, Manifesto, Origami, Feux d'artifice, Sonar et Aquarelle, et sur des fichiers d'essai propres à chaque fonction) :

| Logiciel | Lit | Différences |
|---|---|---|
| Chrome, Edge | tout | référence |
| Firefox | tout | aucune visible |
| Inkscape 1.4 | calques nommés, modes de fusion, textures, ombres, masque | additif lu en `screen` ; `feDropShadow` et `mask-type="alpha"` ne sont pas lus (le SVG ne les emploie pas) |
| VectorCraft 0.3 | calques nommés, modes de fusion, textures, ombres, masque | additif lu en `screen` ; rayon focal d'un dégradé radial (`fr`) ignoré ; un filtre qui ne rendrait que l'ombre n'est pas lu (le SVG ne l'emploie pas) |

Fidélité : converti en pixels par Chrome, le SVG donne l'image du canvas aux bords près (lissage des traits fins) : sur 116 images des 58 galeries, textures chargées, l'écart moyen reste sous 1,1 sur 255 (test `tests/browser/svg.test.html`, qui montre aussi les images les plus éloignées). Deux écarts connus, trop faibles pour se voir : le masque d'écrêtage diffère du canvas aux pixels semi-transparents (bords, ombres) ; une texture ombrée en mode `multiply` (Origami) est fusionnée avec son ombre en un seul élément, alors que le canvas fusionne l'ombre puis la texture.

Poids, à 1200×750 : 25 Ko en médiane. Un motif de texture pèse 81 Ko en moyenne dans le fichier (102 Ko pour le papier) : les galeries à texture vont de 71 à 322 Ko (Forêt fractale), de 46 à 154 Ko compressés ; sans textures, Manifesto pèse 5 Ko. Les galeries denses dépassent 200 Ko (Spirographe 294 Ko, Feux d'artifice 257 Ko). Une A4 à 300 dpi pèse à peine plus : les éléments sont les mêmes, et les motifs gardent leurs 256 pixels (leur grain est donc plus fin à l'impression qu'à l'écran). Rendu : 26 ms au plus ; la première image d'une galerie à texture prend jusqu'à 155 ms, le temps de calculer et d'encoder ses motifs (une fois par motif).

## 2. Les options

Le troisième paramètre de `render` contrôle les couleurs, la densité, les formes et les styles.

### Couleurs

Le plus simple est une palette nommée (voir le nuancier `tools/palettes.html`) :

```javascript
VisualSeed.render(canvas, seed, { engineVersion: 2, palette: 'nuit' });
```

Les couleurs explicites l'emportent sur la palette :

- `backgroundColor` : le fond ;
- `accentColor`, `foregroundColor`, `baseColor` : les trois couleurs des formes ;
- `baseHue` (0-360) : la teinte utilisée quand ni palette ni couleur n'est donnée.

```javascript
VisualSeed.render(canvas, seed, {
  engineVersion: 2,
  accentColor: '#16e955',
  backgroundColor: '#000000',
  foregroundColor: '#f51480'
});
```

### Densité et formes

- `density` (défaut : 5) : nombre de formes (5 formes par unité).
- `shapes` : les formes utilisées et leur fréquence relative (`usage`). Une forme citée est active ; `enabled: false` la désactive. Formes disponibles : `lines`, `circles`, `discs`, `polygons`, `rectangles`, `grids`, `curves`, `blob`, `fractalTree`, `spiralArc`, `rhythmicDots`, `orbitSystem`.

```javascript
VisualSeed.render(canvas, seed, {
  engineVersion: 2,
  density: 10,
  shapes: {
    lines:   { usage: 10 },
    circles: { usage: 20 }
  }
});
```

Chaque forme accepte aussi `sizeSmall`, `sizeMedium`, `sizeLarge` (fréquence de chaque taille), `accentUsage` et `foregroundUsage` (part de chaque couleur, en %) et `jitter` (0-1 : variation aléatoire de la taille ; 0 = toutes les formes à la même taille).

Avec `jitter: 0`, les dimensions sont fixes et se calculent à partir du multiplicateur de taille (`sizeMultipliers`), en px de référence :

- `lines` : une ligne de 100 px × le multiplicateur (une barre de mesure de 39 px : `"sizeMultipliers": { "medium": 0.39 }`) ;
- `rhythmicDots` : 10 points espacés de 20 px × le multiplicateur ;
- `grids` : un carré de 80 px × le multiplicateur de côté ;
- `circles`, `discs`, `polygons`, `rectangles` : la taille moyenne de la forme.

Les courbes, blobs, arbres, spirales et orbites ignorent `jitter`.

### Disposition et rotation

- `layoutModes` : la disposition des formes (`random`, `swarm-small`, `phyllotaxy`, `golden-ratio`, `orthogonal-grid`, `loose-grid`, `staggered-grid`, `hex-grid`, `corner-arc`, `curve-track`, `spiral-layout`, `euclidean-layout`), avec `gridCols` / `gridRows` pour les grilles :
  - `orthogonal-grid` : une forme au centre de chaque case ;
  - `loose-grid` : grille souple, avec une marge d'une case autour et des nœuds déplacés au hasard ;
  - `staggered-grid` : grille en quinconce, une rangée sur deux décalée d'une demi-case ;
  - `hex-grid` : grille hexagonale, chaque nœud à égale distance de ses six voisins (écart horizontal = largeur / `gridCols`, `gridRows` rangées centrées).
- `gridJitter` (0-1) : déplace chaque nœud au hasard, d'une part de la case, pour une grille flottante. Vaut pour `orthogonal-grid`, `staggered-grid` et `hex-grid` (0 par défaut) ; pour `loose-grid`, il remplace sa valeur de 0,5.
- `rotationMode` : l'orientation des formes.
  - `random` : angle quelconque (défaut) ;
  - `straight` : multiples de 90° ;
  - `fixed` : un des angles de `rotationAngles` (en degrés, défaut `[0, 90]`) ;
  - `none` : aucune rotation.

### Styles de rendu

- `styles` : force un effet pour toutes les formes (`true`) ou l'interdit (`false`) : `outline` (contour), `fill` (remplissage), `shadow` (ombre portée), `opacity` (transparence variable).
- `styleProbabilities` : sans forçage, chance (0-100) qu'une forme ait cet effet.

```javascript
VisualSeed.render(canvas, seed, {
  engineVersion: 2,
  styles: { outline: false, shadow: false },
  styleProbabilities: { fill: 100, opacity: 80 }
});
```

### Traits, contours et ombres

Les longueurs sont en px de référence (hauteur de 375 px) : l'image garde ses proportions à toutes les tailles. Une couleur s'écrit avec un rôle de palette (`background`, `accent`, `foreground`, `base`), en hexadécimal (`#7c6cff`, `#7c6cff80`), avec `rgb()` ou avec `hsl()`.

- `lineWidth` : épaisseur des traits (défaut : 1).
- `lineDash` : motif de pointillés de tous les traits du calque (lignes, courbes, grilles, spirales, arbres, contours), en longueurs alternées trait, espace… : `[8, 4]`. Le motif repart du début de chaque trait. Absent ou `[]` : trait plein. Les disques et les points ne sont pas concernés.
- `lineCap` : bout des traits, `butt` (défaut), `round` ou `square`. Avec `round`, le motif `[0, 6]` donne une rangée de points ronds espacés de 6 px.
- `outlineColor` : couleur du contour des formes pleines (cercles, polygones, rectangles, blobs, anneau des orbites). Absent : la couleur de la forme.
- `outlineShade` (-1 à 1) : assombrit (négatif) ou éclaircit (positif) le contour ; -0,4 = 40 % vers le noir. Le contour est dessiné avec chaque forme : une forme opaque cache le contour des formes du dessous.
- `shadowColor` : couleur de l'ombre (défaut : noir à 50 %), ou `"fill"` pour la couleur de chaque forme.
- `shadowOffset` : décalage de l'ombre (défaut : 5), ou `{ "x", "y" }`. Avec 0, l'ombre devient une lueur autour de la forme.
- `shadowBlur` : flou de l'ombre (défaut : 15).
- `outlineShadow` : avec `false`, le contour d'une forme remplie ne projette pas d'ombre ; seul le remplissage la projette. Sans cette option (`true`), le contour a sa propre ombre, qui tombe aussi à l'intérieur de la forme, sur son remplissage : la forme paraît creusée. Le contour reçoit toujours l'ombre des formes posées après lui. Un contour seul (forme sans remplissage) et les traits (lignes, courbes, grilles, spirales, arbres) gardent leur ombre. Le bord extérieur du contour ne projette rien : avec un trait épais, l'ombre paraît un peu plus étroite.

```json
{
  "styles": { "fill": true, "outline": true, "shadow": true },
  "lineWidth": 1.3,
  "outlineShade": -0.4,
  "outlineShadow": false,
  "shadowColor": "fill",
  "shadowOffset": 0,
  "shadowBlur": 6
}
```

## 3. Exemples

> [!NOTE]
> Ces exemples sont écrits en JSON : passez-les tels quels en troisième paramètre de `VisualSeed.render`, ou collez-les dans la zone « Import JSON » du [Labo](lab.html) pour les modifier.

**Organique** : des blobs en essaim.

```json
{
  "engineVersion": 2,
  "density": 8,
  "backgroundColor": "#050505",
  "baseHue": 280,
  "layoutModes": { "swarm-small": 100 },
  "shapes": { "blob": { "usage": 100, "sizeLarge": 50 } },
  "styles": { "fill": true, "opacity": true },
  "styleProbabilities": { "opacity": 40 }
}
```

**Technique** : grilles orthogonales et rectangles au trait.

```json
{
  "engineVersion": 2,
  "density": 12,
  "backgroundColor": "#000800",
  "accentColor": "#00ff44",
  "layoutModes": { "orthogonal-grid": 100 },
  "gridCols": 8,
  "gridRows": 5,
  "rotationMode": "straight",
  "shapes": { "rectangles": { "usage": 70 }, "grids": { "usage": 30 } },
  "styles": { "outline": true, "fill": false }
}
```

**Stellaire** : systèmes d'orbites sur une spirale d'or.

```json
{
  "engineVersion": 2,
  "density": 10,
  "palette": "minuit",
  "layoutModes": { "golden-ratio": 100 },
  "shapes": { "orbitSystem": { "usage": 60 }, "circles": { "usage": 40 } },
  "styles": { "fill": true, "opacity": true, "shadow": true }
}
```

**Fractal** : quelques arbres sur un fond clair.

```json
{
  "engineVersion": 2,
  "density": 4,
  "palette": "encre",
  "layoutModes": { "loose-grid": 100 },
  "rotationMode": "none",
  "shapes": { "fractalTree": { "usage": 100, "sizeLarge": 100 } },
  "styles": { "outline": true, "fill": false }
}
```

## 4. Ce que permet le moteur

**Des choix partout.** Toute option peut être une valeur fixe, une liste (tirage uniforme), une pondération ou une plage :

```javascript
{
  engineVersion: 2,
  density: { min: 8, max: 30, step: 1 },          // plage
  palette: { nuit: 60, aube: 40 },                 // pondération
  shapes: { blob: { usage: { min: 20, max: 60 } } } // aussi dans les formes
}
```

**Des tirages indépendants.** Chaque option et chaque attribut de forme a son propre tirage : changer une couleur, forcer une ombre ou ajouter des formes ne redistribue pas le reste de l'image.

**42 palettes nommées**, 21 sur fond sombre et 21 sur fond clair (`nuit`, `minuit`, `braise`, `jade`, `cyberpunk`, `abysse`, `synthwave`, `glacier`, `sable`, `terracotta`, `sakura`, `pop`, `papier-japon`, `retro`… : voir le nuancier `tools/palettes.html`), ou explicites : `palette: { background, accent, foreground, base }`. Les options `backgroundColor`, `accentColor`, etc. restent prioritaires : pour qu'une palette s'applique entièrement, ne les renseignez pas.

**Une disposition déplaçable** avec `layoutTransform` : la spirale n'a pas besoin de partir du centre.

```javascript
layoutTransform: {
  origin: 'golden',              // center | thirds | golden | corner | edge, ou { x: 0.2, y: 0.7 }
  rotation: { min: 0, max: 90 }, // degrés
  scale: 1.4
}
```

**Une taille modulée par la position** avec `sizeField` : les formes grossissent ou rapetissent selon un dégradé (`linear`, avec `angle`), un halo (`radial`, avec `center`) ou un nuage (`noise`, avec `scale`), entre `min` et `max`. C'est ce qui permet une trame d'imprimerie. Pour des formes régulières, `jitter: 0` dans la forme supprime la variation aléatoire de taille :

```javascript
{
  engineVersion: 2,
  layoutModes: { 'orthogonal-grid': 100 }, gridCols: 12, gridRows: 8, density: 19.2,
  shapes: { discs: { usage: 1, sizeMedium: 100, sizeSmall: 0, sizeLarge: 0, jitter: 0.1 } },
  sizeField: { type: 'radial', min: 0.05, max: 1 }
}
```

**Des calques composés comme dans un logiciel de dessin.** Chaque calque est dessiné à part puis posé avec son opacité et son mode de fusion. Sa graine dérive de son `id` : ajouter un calque ne modifie pas les autres. Un calque peut être présent au hasard (`presence`, en %), recevoir un aplat de couleur (`layerFill`, couleur ou rôle de palette), ou reprendre les formes d'un autre calque avec `seedFrom` (utile pour un défaut de repérage : mêmes formes, autre encre, légèrement décalées) :

```javascript
VisualSeed.render(canvas, 'ma-graine', {
  engineVersion: 2,
  layers: [
    { id: 'fond', palette: 'nuit', density: 8 },
    { id: 'voile', presence: 60, layerFill: 'accent',
      layerOpacity: { min: 0.2, max: 0.6 },
      compositeOperation: { multiply: 50, overlay: 30, 'soft-light': 20 } }
  ]
});
```

**Un dégradé de calque** avec `layerGradient`, peint après `layerFill` et avant les formes :

- `type` : `linear` (défaut) ou `radial` ;
- `angle` (linéaire, en degrés) : 0 de gauche à droite, 90 de haut en bas (défaut) ;
- `center` (radial) : `{ x, y }` entre 0 et 1, ou `"origin"` pour l'origine de la disposition du calque (`layoutTransform.origin`, tirage compris) ;
- `radius` (radial, px de référence) : absent, le dégradé va jusqu'au coin le plus éloigné ;
- `stops` : les arrêts, chacun avec `at` (0-1), `color` (rôle ou couleur) et `opacity` (0-1, défaut 1). Avant le premier arrêt et après le dernier, la couleur reste celle de l'arrêt le plus proche.

```javascript
// Un ciel qui s'éclaircit vers l'horizon (galerie Pluie)
layerGradient: {
  type: 'linear', angle: 90,
  stops: [
    { at: 0.18, color: 'accent', opacity: 0 },
    { at: 0.74, color: 'accent', opacity: 0.44 },
    { at: 1, color: 'accent', opacity: 0.22 }
  ]
}
// Un halo centré sur l'origine tirée de la gerbe (galerie Feux d'artifice)
layerGradient: {
  type: 'radial', center: 'origin', radius: 150,
  stops: [{ at: 0, color: 'accent', opacity: 0.55 }, { at: 1, color: 'accent', opacity: 0 }]
}
```

Deux modes ne mélangent pas les couleurs mais choisissent où le calque se pose : `source-atop` (« Masque d'écrêtage ») ne dessine que là où quelque chose est déjà peint, et `destination-over` (« Derrière ») dessine sous ce qui est déjà peint. Pour des plis visibles sur des feuilles mais pas sur le fond (galerie *Origami*) : le premier calque a un fond transparent (`backgroundColor: 'rgba(0, 0, 0, 0)'`), les plis sont en `source-atop`, et un dernier calque `layerFill: 'background'` en `destination-over` pose le fond dessous.

**Un identifiant visible pour le réglage.** `VisualSeed.showDebug = true` inscrit l'`id` du document sur l'image ; c'est désactivé par défaut.

## 5. Les générateurs dans une page

Un générateur (`generators/*.json`) décrit une image de base et ses axes de variation. `resolveGenerator(gen, graine, axesImposés)` tire la valeur de chaque axe d'après la graine et rend un document pour `VisualSeed.render` ; un axe imposé ne change que ce qui en dépend.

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

`renderGenerator(canvas, gen, graine, axesImposés)` fait les deux et rend les valeurs d'axes tirées. Si le générateur a des textures (`usesTextures(gen)`), appelez d'abord `await VisualSeed.initTextures()`. `renderGeneratorSVG(gen, graine, axesImposés, options)` rend la même image en SVG (voir « Export SVG », partie 1).

Dans une galerie, le bouton **« Copier le code »** de l'agrandissement donne ces lignes pour l'image affichée : sa graine, ses axes imposés, et `initTextures` si le générateur a des textures. Les chemins visent une copie du dépôt dans un dossier `visualseed/` à côté de la page ; un commentaire donne l'adresse jsDelivr du dépôt public, à utiliser sans copie.

### Choisir un générateur d'après la graine

Pour donner une image à chaque élément d'une liste (playlists, projets, articles) sans fixer le générateur, `pickGenerator(generators, graine)` en tire un d'après la graine. Chaque générateur reçoit un score qui ne dépend que de la graine et de son identifiant, et le plus fort l'emporte : la même graine donne toujours le même générateur, l'ordre de la liste ne compte pas, et ajouter ou retirer un générateur ne change que les images qu'il gagne ou qu'il perd.

```javascript
import { VisualSeed } from './visualseed/js/VisualSeed.js';
import { pickGenerator, renderGenerator, usesTextures } from './visualseed/js/generator.js';

const ids = ['skyline', 'synthwave', 'origami', 'kaleidoscope'];
const generators = await Promise.all(
  ids.map(async id => (await fetch(`./visualseed/generators/${id}.json`)).json())
);
if (generators.some(usesTextures)) await VisualSeed.initTextures();

for (const canvas of document.querySelectorAll('canvas[data-id]')) {
  const seed = canvas.dataset.id; // identifiant stable de l'élément
  renderGenerator(canvas, pickGenerator(generators, seed), seed);
}
```

Un troisième paramètre impose le générateur choisi par l'utilisateur : `pickGenerator(generators, seed, choix)` le rend s'il est dans la liste, et tire d'après la graine sinon (identifiant inconnu ou vide). Une liste vide donne `null`. La graine doit être stable : l'identifiant de l'élément, pas sa position dans la liste, qui change dès qu'un élément passe devant.

---

Pour aller plus loin : le format des générateurs est décrit en tête de `js/generator.js`, et le Labo permet de les créer sans écrire de code (voir le README).
