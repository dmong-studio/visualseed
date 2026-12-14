# Contributing to VisualSeed

This page explains how to help, and why code pull requests are not accepted for now.

## Contributions we welcome

- **Bug reports.** VisualSeed is deterministic: with the gallery, the seed and the axis values,
  we can redraw the exact image you saw. Click the image in its gallery to enlarge it, click
  **Copy code**, and paste the code in the issue. For a generator made in the Lab, attach its
  JSON. Use the bug report template.
- **Gallery ideas.** Describe the image first (what it should look like, which axes should
  vary), then what you would use it for (covers, headers, wallpapers…).
- **Your generators.** If you made a generator in the Lab, share its JSON and a few seeds in
  [Discussions](https://github.com/dmong-studio/visualseed/discussions).
- **Translation feedback.** The interface is in English and French; the galleries are written
  in French and translated into English. Corrections from native speakers are welcome.
- **Documentation feedback.** Report unclear sentences, broken links or wrong examples in an
  issue.

## Code pull requests

- This repository is a published copy: the author works in a private repository and copies
  each release here. A pull request merged here would be overwritten by the next copy.
- VisualSeed is maintained by one person, who reviews every change to the engine and the
  galleries by eye.
- A change to the engine or to a gallery changes images that people already use (see
  "Stability" in the README). Each one has to be weighed and listed in the CHANGELOG.

So for now, code pull requests are closed with thanks and an invitation to open an issue
instead; a fix described in an issue is carried over by the author, with credit. This may
change if there is demand.

## Exploring the code

No build step: clone, run `npm start`, open http://localhost:8080. Tests: `npm install`
(Prettier and axe-core only), then `npm test`, `npm run test:browser` (Chrome or Edge) and
`npm run format:check`.

A note on language: code comments, the generator guide and the galleries' original texts are
in French; identifiers, the README, the CHANGELOG and this file are in English. Issues and
discussions are welcome in English or French.

## Security

Please do not report a vulnerability in a public issue: see [SECURITY.md](SECURITY.md).

## Conduct

Please be respectful in issues and discussions.
