# Changelog

All notable changes to VisualSeed are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

In VisualSeed, the compatibility contract covers the **images** as well as the code:

- **The same document always gives the same image.** Every document records the engine
  version that draws it (`engineVersion`). A change that would alter the image of an
  existing document needs a new engine version, which sits next to the old one.
- **A gallery may change between minor versions.** Every release that changes the images
  of a gallery lists it under **Gallery images**, with what changes. To keep your images,
  copy the generators you use into your project, or pin a release.

## [Unreleased]

## [1.0.0] - 2026-12-15

First public release, under the MIT License.

### Added

- Deterministic engine (`engineVersion: 2`): a seed and a document of layers always give
  the same image. Independent random streams per option and per shape attribute, choices
  everywhere (lists, weights, ranges), 42 named palettes, 30 procedural textures, layers
  composited with opacity, blend modes and probabilistic presence, `seedFrom`,
  `layoutTransform`, `sizeField`, orthogonal, soft, staggered and hexagonal grids,
  floating grids, dashed strokes, outlines in another color, layer gradients, shadows
  and glows, `outlineShadow`.
- Generators: a JSON format for a base image and axes of variation (Lab patches or
  hand-written placeholders), author translations (`i18n` blocks), a validator, and
  `resolveGenerator`, `renderGenerator`, `pickGenerator` (the seed chooses the
  generator) and `usesTextures`.
- 58 galleries, written in French, all with an English translation.
- SVG output: `VisualSeed.renderSVG` and `renderGeneratorSVG` return the same image as
  an SVG string, without a canvas, in a browser, a Web Worker or Node. One named group
  per layer (Inkscape layers), textures as PNG patterns or left out, shadows, masks and
  blend modes.
- Rendering outside the page: in a Web Worker (`OffscreenCanvas`), or in Node with a
  canvas library handed to `VisualSeed.createCanvas`.
- Gallery pages: showcase, anatomy of each axis, random seeds, and an enlarged view
  with a free seed, seven formats plus custom sizes up to 8000 px, PNG or SVG download,
  and **Copy code**.
- The Lab: layer editor and Generator panel (axis recipes, variants, continuous axes,
  Combination view, axis preview, showcase), undo and redo, image export, translations,
  publishing through the local server or JSON download on a static host.
- Demo page (`demo.html`): default covers, blog headers, a consistent series, image of
  the day, how it works, each with its code.
- English and French interface on every page.
- Accessibility, taken into account with RGAA 4.1.2 (WCAG 2.1) as a reference, without a
  formal audit: skip link, the same navigation on every page, keyboard access to every
  image and layer, the Lab's areas stacked below 1,000 px, with a Layers · Image · Settings
  bar and touch-sized controls on phones and tablets. Known limits are listed in the
  README; accessibility will keep improving in later releases.
- Local development server (`npm start`) that can publish a generator from the Lab.
- Node and browser test suites, including a blank-image check of every gallery and an
  SVG-to-canvas fidelity check, and an accessibility check with axe-core.

### Gallery images

- Starting point: every gallery as published in 1.0.0.

[Unreleased]: https://github.com/dmong-studio/visualseed/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/dmong-studio/visualseed/releases/tag/v1.0.0
