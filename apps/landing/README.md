# Epicenter website

This Astro app builds the homepage at [epicenter.so](https://epicenter.so/).
From the repository root, run `bun install` and `bun dev:landing` to work on it,
or `bun run --cwd apps/landing build` to generate `apps/landing/dist/`.

Pull requests get a Worker preview. A merge to main deploys the build to the
`landing` Worker, which serves [epicenter.so](https://epicenter.so/) and
[landing.epicenter.workers.dev](https://landing.epicenter.workers.dev/). There
is no other way to publish.

## Decisions

**One Worker serves epicenter.so.** The domain is declared in `wrangler.jsonc`,
so the site and its address change in the same commit. A Cloudflare Pages
project used to serve the domain from hand uploads. It drifted from this code,
and it kept serving deleted pages for up to a week.

**Only fingerprinted assets get a year of immutable browser caching.**
`public/_headers` applies that policy to `/_astro/*` through Workers static
assets. HTML keeps Cloudflare's default revalidation so a returning visitor
gets the current page. Caching every path for a year would keep old HTML and
unversioned public files after a deploy.

**www.epicenter.so redirects in Cloudflare, not in this Worker.** A Redirect
Rule on the epicenter.so zone, "Redirect www to epicenter.so", sends every
`https://www.*` request to the same path and query on epicenter.so with a 301.
A proxied `www` A record to `192.0.2.1`, an address that is never reached,
lets that rule see the requests. Serving www from the Worker would need a
script in front of static assets for one redirect; the rule needs none.

**The site is static HTML with one layout.** `BaseLayout` brings the header, the
footer and the saved theme. It uses no UI framework, Tailwind or shared component
package, because every page is text and links, and the homepage's launcher is
strings of HTML and one small script. Add one when a page needs it.

**The homepage opens on a launcher of five small apps.** Tasks, Notes, Capture,
Reading and Habits each show three faces in one window: the app, its code and
its files. Every face is drawn at build time with Tasks open, so the page reads
with JavaScript off; `src/launcher/page.ts` redraws an app after each press. A
press changes sample records in the page and nothing else: the Files face shows
the file the real action would write. The grid of nine app icons and the single
Tasks demo lost because neither showed how little code an app is.

**The code on the homepage is code that ran.** `src/launcher/home/` holds the
five apps and their `epicenter.ts` as they ran against `@epicenter/core` 0.3.0,
and the line counts under each icon are counted from those files at build time.
They are stored as `.txt`, so the formatter cannot change a count the page
states and the typecheck does not need the package. The terminal and agent
output in `index.astro` is copied from that same run. Change the sources, run
them, and paste the new output together.

**Setup opens with one prompt for the visitor's agent.** The box under "Set
it up." copies `docs/agent-setup.md` whole, imported at build time, so the
page, GitHub and what an agent receives are one text. It shows the first
lines and links to the rest, since a person should be able to read what
they paste into an agent that can change their files. The hand steps stay
below it. Refused: a one-line prompt that tells the agent to fetch the guide
from a URL, which fails where an agent has no network and hides what runs.

**Every page shares one link preview.** `public/og.png` is the homepage's
headline and its five app icons at 1200×630, made by screenshotting the live
homepage with the rest hidden. Remake it when the headline or the apps change.

**A page stays only if someone needs it.** `/whispering/` is where the released
app and the old Whispering domains send people. The blog, logo, privacy and
terms pages had no such reader, so they are gone; Git keeps them.

**The site opens light and remembers the switch.** It saves `light` or `dark`
under `theme` in `localStorage`, and `theme-script.astro` sets `.dark` before the
page paints. `mode-watcher`, which shadcn-svelte uses, lost because it ships a
Svelte runtime.

**Cloudflare Web Analytics counts visits; there is no privacy or terms
page.** It is switched on for the epicenter.so zone in Cloudflare's
dashboard, not in this code: Cloudflare adds its beacon script to each page
as it serves it. It sets no cookies and does not fingerprint visitors, so there
is no consent to ask for, and the AGPL already grants use of the code without
warranty. Turning it off is a dashboard switch and changes nothing here.
Refused: an analytics script in this code, which needs a server or a vendor
and a promise someone must keep true.

**Raised means press me.** A button (`.cta`) is the logo's disc stretched into
a pill, standing 4px above a copy of itself in the logo's gray. It lifts 2 on
hover and presses flat onto its copy. Each page's main button is `.cta.tall`,
two steps; a side door is `.cta.quiet`, gray. The theme switch has no face: it
shows a footprint on hover and sinks 2 while pressed. The command to copy is a
hollow with its Copy key inside. The launcher's window lies flat with a soft
shadow, because the controls inside it are the raised things. These are the
rules the personal apps in a home follow, written here in plain CSS because
this site has no component package: `styles/home.css` copies the apps'
controls for the launcher. Underlined text links lost for actions: nothing said
they could be pressed. A link to somewhere else on the page or to a place to
read (`.more`) is underlined.

**Pages take their colors from `styles/site.css`.** The launcher's window is
the exception: each app wears its own colors (`[data-skin]` in
`styles/home.css`), light and dark, and follows the `.dark` switch with the
rest of the page.
Muted words on tinted controls and selected rows mix toward the app's
foreground to keep at least 4.5:1 contrast in both themes. Full foreground
lost because a smaller adjustment keeps the quieter text distinct.
