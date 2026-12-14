# Security Policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

- Preferred: GitHub → *Security* tab → *Report a vulnerability* (private advisory).
- Or by email: dmong-studio@proton.me, with a subject starting with `[SECURITY]`.

VisualSeed is maintained by one person: reports are acknowledged within **7 days** (best
effort), and a fix or a mitigation plan follows once the report is assessed. Credit is given
in the release notes unless you prefer otherwise. There is no bug bounty.

## Scope

**VisualSeed is made to be published online.** The galleries, the Lab, the demo and the
control sheets are static pages: host them on GitHub Pages or any static host, as they are.
There is no server component to run in production, no account, no cookie, and the pages load
nothing from other sites. The library runs in the browser, in a Web Worker or in Node.

Every page declares a Content Security Policy in a `<meta>` tag: scripts only from the site
itself (no inline script, no `on…` attribute), requests only to the site itself, no plugin, no
`<base>`. Even if someone managed to insert markup into a page, the browser would not run a
script from it. The
Lab's draft, the image sent to the Lab and a pasted JSON are treated as untrusted: more than
2 MB, unreadable, malformed or over the cost caps below, they are refused with a message.

One limit comes from GitHub Pages, which does not let a site set HTTP headers: the
`frame-ancestors` directive cannot be used, so another site can show the pages in a frame
(clickjacking). The Lab has no action that reaches beyond the visitor's own browser.

In scope:

- **Untrusted generators and documents.** A generator or document JSON can come from anyone:
  a file shared by someone else, a draft kept in the browser, a JSON fetched by a site that
  uses VisualSeed for its own users' generators. Issues where such a file injects markup or
  script into a page (titles, descriptions, captions, translations, numbers), pollutes
  prototypes (`__proto__`, `constructor`, `prototype` keys), or makes the SVG output carry
  active content are in scope.
- **SVG output.** `renderSVG` and `renderGeneratorSVG` write text into the file (the `title`
  option, layer ids): an escaping flaw there is in scope.
- **Code to copy.** The galleries' *Copy code* button and the demo's *View code* write seeds,
  axis values and ids into a snippet meant to be pasted into another site: a value that can
  break out of that snippet's `<script>` is in scope.
- **The development server** (`tools/serve.mjs`, `npm start`) is the only part that must not
  go online. It only exists so that the Lab's **Publish** button can write into `generators/` on
  your own machine: it listens on 127.0.0.1 only, answers only requests addressed to
  `localhost` or `127.0.0.1` on its port (a page that rebinds its own domain name to your
  machine is refused), and serves the site's files only (no dot-files such as `.git/`, no
  `node_modules/`, no backup files). It is not made to be exposed on a network (public
  interface, proxy). Online, you do not need it: Publish downloads the JSON instead. Ways to
  make it write outside `generators/`, to read other files through it, or to make a page from
  another site publish through it, are in scope.

**Cost caps.** A generator could ask for an image heavy enough to freeze a tab or exhaust
Node's memory. The engine caps that work (`js/engine/limits.js`): density 2000 per layer
(10,000 shapes), 20,000 shapes per image across all layers (later layers get what is left), 50
layers, noise `scale` 100, 64 numbers in `lineDash`, 64 gradient stops; a larger value is drawn
at the cap, a non-finite one at its default. `validateGenerator` reports
these caps, and also 2 MB of JSON, 30 axes, 200 values per axis, `samples` 50 and range bounds
within ±1,000,000, **before** it resolves any document. If you build a site that draws
generators supplied by your users, run the validator first and cap the image size on your side
(the galleries allow 8000 px): the canvas size is the caller's choice. A way around these caps
is in scope.

Out of scope: self-XSS through one's own developer tools; issues that need a compromised
machine or browser; denial of service by drawing very large images in one's own browser.

## Good-faith research

Testing against your **own** copy is welcome and will never be met with legal threats. Please
do not test against sites run by other people without their permission.
