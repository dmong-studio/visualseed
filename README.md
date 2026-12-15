# VisualSeed

**One seed, one image.** Deterministic, royalty-free abstract images, in plain JavaScript. No dependency, no build step.

[🇫🇷 Version française](README.fr.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/dmong-studio/visualseed/actions/workflows/ci.yml/badge.svg)](https://github.com/dmong-studio/visualseed/actions/workflows/ci.yml)

![Eight cover cards, each with a playlist title under an abstract image: Morning Pages, Side Project, Lo-fi Beats, Sunday Jazz, Moving Checklist, Coffee Shop, Chord Studies, Rain Sounds](docs/images/covers.webp)

_Each title is the seed: `pickGenerator` chooses one of the 58 galleries, which draws the cover. No image file is stored._

**[Live demo](https://dmong-studio.github.io/visualseed/demo.html)** · [Galleries](https://dmong-studio.github.io/visualseed/) · [Lab](https://dmong-studio.github.io/visualseed/lab.html)

Give VisualSeed a string (an id, a title, a URL, a date) and a generator, and it draws an image. The same string always gives the same image, on any machine, so you never have to store or upload it. The repository comes with 58 ready-made generators, each shown in its own gallery, and a Lab to create new ones without writing code.

## What you can do with it

### Default covers

A playlist, a project, a notebook or a user profile gets its cover from its id, with no file to upload or store: `pickGenerator(generators, item.id)` chooses the generator, and `renderGenerator(canvas, gen, item.id)` draws the image. If you add a generator later, only a few covers move to it; the others stay the same.

### Blog headers

![Six blog post headers, each labelled with its URL and gallery: Fractal Forest for recursion, Network for graph databases, Topography for gradient descent, Waves for the event loop, Origami for layered architecture, Circuit for hardware](docs/images/blog.webp)

Each page gets its own header: the seed is the page's URL, so the header stays the same from one visit to the next. The generator is chosen from the post's topic: a fractal forest for recursion, a network for graph databases. The 1200 × 630 sharing image (`og:image`) can be exported from a gallery, or produced at build time with the SVG renderer in Node.

<details>
<summary>Topic → gallery table used by the demo</summary>

| Topic | Gallery |
|---|---|
| recursion, trees | Fractal Forest, Herbarium |
| graphs, networks | Network, Constellation |
| optimization, gradients | Topography |
| async, events, signals | Waves |
| layers, caches | Origami |
| immutable data, types | Crystals |
| hardware, embedded | Circuit |
| dependencies | Solar System |
| symmetry, algorithms | Kaleidoscope |
| history, undo, versions | Echo |
| concurrency, branch merging | Collision |
| streams, pipelines | Tunnel, Vortex |
| grids, layout | Primary Grid, Mosaic |
| image processing | Newsprint, Halftone Eclipse |
| sound, music | Sheet Music, Waves |
| randomness, probability | Confetti, Pointillism |
| pathfinding | Maze |
| distributed systems | Archipelago |

A post without a known topic draws its header from a selection of understated galleries (Aurora, Topography, Horizon, Skyline, Cosmic Dawn, Eclipses, Karesansui, Tree and Moon, Synthwave, Fractal Forest).

</details>

### A consistent series

![Six square podcast covers from the Skyline gallery, Synthwave palette, silhouette style, seeds episode-1 to episode-6](docs/images/series.webp)

Fix the palette and the style; each episode's seed varies the rest.

```js
const { doc } = resolveGenerator(gen, 'episode-12', { palette: 'synthwave', rendu: 'silhouette' });
```

Axis names and values are the generator's identifiers (the galleries are written in French: `rendu` is the Style axis). You will find them in the copied code and on the control sheet (`tools/planche.html?gen=<id>`). You don't have to type them yourself: click an image in a gallery to enlarge it, then click **Copy code** to get the JavaScript embed code for that image.

### Create a generator without code

![The VisualSeed Lab: layers on the left, the image in the center with an axis preview strip below it, the active layer's settings on the right, and the Generator panel in Combination view](docs/images/lab.webp)

The Lab lets you create a generator without writing code. You build an image layer by layer, turn it into a generator, then add axes: ready-made recipes (palettes, density, layout, origin…) or hand-made variants. You then compose the showcase, check the gallery preview, and download the JSON to hand to your developers. See [The Lab](#the-lab) below.

## Quick start

Copy the repository (or just `js/` and the generators you use) into a `visualseed/` folder next to your page:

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

- Pages must be served over HTTP (ES modules do not load from `file://`). Any static server works.
- Without a copy, jsDelivr serves the repository: replace `./visualseed/` with `https://cdn.jsdelivr.net/gh/dmong-studio/visualseed@1.0.0/`.
- Some generators use textures: call `await VisualSeed.initTextures()` first (`usesTextures(gen)` tells you when).
- To let the seed choose the generator too, load several and use `pickGenerator(generators, seed)`.
- Every gallery's enlarged view has a **Copy code** button that writes this snippet for the image on screen.

**PNG or SVG, in the browser or in Node.** `VisualSeed.renderSVG(seed, doc, { width, height })` and `renderGeneratorSVG(gen, seed, overrides, options)` return the same image as an SVG string, without any canvas, so they also run in Node with no library:

```js
import { readFile, writeFile } from 'node:fs/promises';
import { renderGeneratorSVG } from './visualseed/js/generator.js';

const gen = JSON.parse(await readFile('./visualseed/generators/skyline.json', 'utf8'));
const svg = renderGeneratorSVG(gen, '/blog/understanding-recursion', {}, { width: 1200, height: 630 });
await writeFile('header.svg', svg);
```

Each layer is a named group, so the file opens in Inkscape and other vector editors with named layers (checked in Chrome, Firefox, Inkscape 1.4 and VectorCraft 0.3). PNG output in Node, and textures, need a canvas library such as `@napi-rs/canvas`, handed to `VisualSeed.createCanvas`; nothing is added to this project's dependencies. The engine also draws in a Web Worker (`OffscreenCanvas`).

## How it works

![Two strips of six Skyline images. Top: seed skyline-1 in six palettes, only the colors change. Bottom: the same axes with seeds a to f, the city and the sky change but the style stays](docs/images/how-it-works.webp)

The same seed always gives the same image. Changing an axis value only changes what that axis controls: in the top strip, only the colors change.

A **generator** is a JSON file: a base image made of layers (shapes, layout, colors, blend modes, textures) and **axes** of variation (palette, composition, density, origin of an effect…). For a given seed, each axis draws its value from its own random stream: imposing one axis (`{ palette: 'nuit' }`) leaves every other choice where it was. The engine then draws the resulting document with its own seeded random generator: nothing depends on `Math.random` or on the time of day.

## Stability

The same document always gives the same image: every document records the engine version that draws it (`engineVersion`, today `2`), so a future engine will sit next to this one instead of changing existing images. New engine options only act where a document uses them. A gallery may change between minor versions, and every change is listed in the [CHANGELOG](CHANGELOG.md). To keep your images, copy the generators you use into your project, or pin a release.

## The pages

The site is static: open it locally with `npm start` (or any static server), or online on [GitHub Pages](https://dmong-studio.github.io/visualseed/).

| Page | What it does |
|---|---|
| `demo.html` | The use cases above, live: covers, blog headers, series, image of the day, how it works |
| `index.html` | The galleries: one page per generator with its showcase, an anatomy of each axis, random seeds, and an enlarged view |
| `lab.html` | The Lab: layer editor and Generator panel |
| `tools/planche.html?gen=<id>` | Control sheet of a generator: detailed validation, more seeds |
| `tools/couvertures.html` | All showcases on one page, to compare galleries |
| `tools/palettes.html` | The 42 engine palettes |

![A gallery page: title Fractal Forest, a woodblock-print landscape description, one chip per axis, and the first showcase image](docs/images/gallery.webp)

Click any gallery image to enlarge it. There you can type another seed (a title, `/blog/understanding-recursion`, a date), choose a format (16:10, 1200 × 630 sharing image, 3000 × 3000 square, desktop, phone, A4 at 300 dpi, or custom up to 8000 px) and download it as PNG or SVG.

![The enlarged view of an Origami image, A4 landscape at 300 dpi, SVG selected, with Download SVG, Copy code and Open in the Lab buttons](docs/images/export.webp)

The interface is in English and French (FR / EN switch on every page). The galleries are written in French and translated into English by their authors. Their identifiers (axis names, values, layer ids) stay in French.

## The Lab

The Lab (`lab.html`) is designed for a computer screen. Below 1,000 px wide, its areas stack (layers and generator, image, settings) and the page scrolls; a bar at the bottom of the screen (Layers · Image · Settings) jumps to each area. On a touch or narrow screen, buttons and fields are at least 44 px high.

- **Layers**: shapes, layout, palette and colors, render styles, strokes, outlines and shadows, blend modes, textures; move them up and down the stack.
- **Generator panel**: start a generator from the current image, add axes from recipes or as variants (each variant only stores what differs from the base), continuous axes, weights.
- **Combination view**: pick a value for each axis, or let the seed draw it, and see exactly what the gallery will draw; compose the showcase from there.
- **Axis preview**: every value of the axis being edited, side by side, under the image.
- **Undo / Redo** (Ctrl+Z, Ctrl+Y) for every edit, **Export** of the image (formats of the enlarged view, PNG or SVG), **Translations** of the generator's texts.
- **Publish**: with `npm start` (`tools/serve.mjs`, local only), writes `generators/<id>.json` and adds it to the index. On a static host such as GitHub Pages, Publish downloads the JSON instead: put it in `generators/` and add its id to `generators/index.json`.

## Generator format

```json
{
  "id": "my-generator",
  "lang": "en",
  "title": "My generator",
  "engineVersion": 2,
  "layers": [ … ],
  "axes": {
    "palette": { "label": "Palette", "values": { "nuit": 2, "papier-japon": 1 } }
  },
  "showcase": [ { "seed": "abc", "axes": { "palette": "nuit" }, "caption": "Night palette." } ]
}
```

An axis changes the layers either through **patches** (what the Lab writes: per value, only the options that differ from the base) or through **placeholders** written by hand (`{ "$axis": "palette" }`, with optional `map`, `default`, or a shared table in `defs`). `lang` gives the language of the author's texts; optional `i18n` blocks next to each text carry translations (`"i18n": { "en": { "label": "Dust" } }`). The full format is described at the top of [js/generator.js](js/generator.js), and `npm test` checks that every published generator is valid.

## The engine

`js/VisualSeed.js` draws a document of layers on a canvas (`render`) or as SVG (`renderSVG`). Dimensions are proportional to the canvas (600 × 375 is the reference), so an image keeps its composition at every size.

- independent random streams per option and per shape attribute: changing a color moves nothing;
- choices everywhere: lists, weights, ranges `{ min, max, step }`;
- 42 named palettes (21 dark, 21 light) and 30 procedural textures;
- layers composited like in a drawing program: opacity, blend modes, probabilistic presence, layer fill or gradient (`layerGradient`);
- `seedFrom`: a layer reuses another layer's exact shapes (halos, drop shadows, misregistration);
- `layoutTransform`: origin, rotation and scale of a layer's layout; scale 0 sends every shape from one point (rays, waves, targets);
- `sizeField`: shape size follows a gradient, a halo or a cloud (halftones, perspective);
- grids (orthogonal, soft, staggered, hexagonal), floating grids (`gridJitter`), fixed lengths (`jitter: 0`);
- dashed strokes (`lineDash`, `lineCap`), outlines in another color (`outlineColor`, `outlineShade`), shadows and glows (`shadowOffset`, `shadowBlur`, `shadowColor: "fill"`), with or without the outline's own shadow (`outlineShadow`).

All options, with examples, are described in [visualseed-generator-guide.md](visualseed-generator-guide.md) (in French).

## Tests

```sh
npm install              # only installs Prettier and axe-core (tests)
npm test                 # Node: engine, generators, translations, server, SVG, PNG encoder, demo (Node 22+)
npm run test:browser     # Chrome or Edge headless: Lab, galleries, demo, SVG fidelity, textures in a Worker (CHROME_PATH if needed)
npm run format:check     # code formatting (npm run format fixes it)
```

The browser tests draw a control sheet for **every** gallery and check that no image is blank, so a new gallery is tested automatically. They also run [axe-core](https://github.com/dequelabs/axe-core) on the gallery list, a gallery, the enlarged view, the demo and the Lab (dialogs included, and at 700 and 390 px wide), and check the skip link, keyboard use and focus return (`tests/browser/a11y.test.html`).

## Accessibility

Accessibility was taken into account during development, with [RGAA 4.1.2](https://accessibilite.numerique.gouv.fr/), the French accessibility standard based on WCAG 2.1, as a reference. This is not a formal audit, and the site does not claim any conformance level. What is in place: a "Skip to content" link at the top of every page, the same navigation on the three pages, images to enlarge as buttons, focus returned after every dialog, field contrast, language of each author text.

Accessibility will keep improving in later releases; your feedback will help.

Known limits:

- the Lab is designed for a computer screen; below 1,000 px wide, its areas stack;
- an image's text alternative is written in the interface language: a seed or a name in another language is read with the interface's pronunciation;
- the site has been tried with the NVDA screen reader by its author only, not yet by people who use one every day;
- the tool pages (`tools/planche.html`, `tools/couvertures.html`, `tools/palettes.html`) are author tools and have not been checked.

To report an accessibility problem, open an issue with the page, the browser and, if relevant, the assistive technology you use.

## Contributing and security

Bug reports and gallery ideas are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Code pull requests are not accepted for now; the file explains why. To report a vulnerability privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 dmong-studio. The fonts in `assets/fonts/` (Inter, Outfit, JetBrains Mono) are under the SIL Open Font License 1.1. The images you make with VisualSeed are yours.
