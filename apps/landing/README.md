# Epicenter website

This SvelteKit app builds [Epicenter](https://epicenter.so/) at `/` and the
[developer site](https://epicenter.md/) at `/developers/`. Both paths work
on localhost and PR previews.
From the repository root, run `bun install` and `bun dev:landing` to work on it,
or `bun run --cwd apps/landing build` to generate `apps/landing/dist/`.

From `apps/landing`, run `bun run check:build` to build once and dry-run
each Worker. When someone needs a shareable preview, review the code first,
then run `bun run upload:preview <PR-number>` with Wrangler signed in.
It uploads the prepared files to `landing-preview` and prints the URL. `bun run verify` checks both live domains.
The normal production path is a merge to main. For an intentional local
deployment, `bun run deploy` checks a fresh build before uploading.

## Decisions

**The Whispering update feed is a static file.** The [release command](../whispering/README.md#releases)
prepares it for review. A missing `/whispering/latest.json` returns a
non-cacheable 204 so installed clients can check before the first release
or after a withdrawal. Other errors reach the client.

**SvelteKit owns the build.** CI uses `bun run upload` on a clean runner
with the checked `dist/` artifact and the same revision of the Worker.
Wrangler's top-level target owns the two custom domains. Its preview
environment has no routes. A Wrangler build hook would rebuild the
artifact with credentials in scope.

**One Worker serves both domains.** SvelteKit prerenders the two documents once.
`worker.js` maps the root, robots file and sitemap on epicenter.md to
`/developers/` and sends Whispering links back to epicenter.so. Both domains
use the same version of the static assets. Keeping them on one Worker makes
previews and rollbacks atomic. Test each locally with
`bunx wrangler dev --local --local-upstream epicenter.md` or
`--local-upstream epicenter.so` after building. In Cloudflare, a zone redirect
for www.epicenter.md must match only www. An apex redirect runs before the
Worker and hides the developer site.

**Only fingerprinted assets get a year of immutable browser caching.**
`public/_headers` applies that policy to `/_app/immutable/*` through Workers static
assets. HTML keeps Cloudflare's default revalidation so a returning visitor
gets the current page. Caching every path for a year would keep old HTML and
unversioned public files after a deploy.

**www.epicenter.so redirects in Cloudflare, not in this Worker.** A Redirect
Rule on the epicenter.so zone, "Redirect www to epicenter.so", sends every
`https://www.*` request to the same path and query on epicenter.so with a 301.
A proxied `www` A record to `192.0.2.1`, an address that is never reached,
lets that rule see the requests. Serving www from the Worker would need a
script in front of static assets for one redirect; the rule needs none.

**The two pages share metadata and keep their own layouts.** The street
uses full-screen scenes, two compressed images and a single painting that
holds the SVG lights on the same crop as the windows. CSS handles movement,
with reduced motion respected and sound off until requested. The text and
links work without JavaScript. Developer pages use the header, footer and
theme switch in BaseLayout. Both use plain CSS because the launcher also
renders markup at runtime and the street has a distinct design.

**The developer homepage opens on a launcher of five small apps.** Tasks, Notes, Capture,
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
output in `src/routes/developers/+page.svelte` is copied from that same run. Change the sources, run
them, and paste the new output together.

**Each homepage has its own 1200×630 preview.** Capture the street and
headline for `public/og.jpg`, and the headline and five app icons on black
for `public/developer-card.png`. The canonical URL and social image use the
public domain even when served from a preview.

**A page stays only if someone needs it.** `/whispering/` is where the released
app and the old Whispering domains send people. The blog, logo, privacy and
terms pages had no such reader, so they are gone; Git keeps them.

**The mark keeps its white front disc in both themes.** The header and
footer use the favicon. Each launcher icon and the small mark beside its
app name have the same black squircle and the app’s coloured disc behind
the white one. The tile keeps both discs visible on a light page.
Its outline follows the fourth-power curve `x⁴ + y⁴ = 1` with 16 cubic
segments. The 24px mark uses the same path scaled to its box.

**The developer page always opens dark.** `src/hooks.server.ts` writes the initial theme
into the HTML. The switch applies for this visit so an old preference cannot
override the opening. The street uses its own dusk palette.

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
this site has no component package: `styles/launcher.css` copies the apps'
controls for the launcher. Underlined text links lost for actions: nothing said
they could be pressed. A link to somewhere else on the page or to a place to
read (`.more`) is underlined.

**Developer pages take their colors from `styles/site.css`.** The launcher's window is
the exception: each app wears its own colors (`[data-skin]` in
`styles/app-themes.css`), light and dark, and follows the `.dark` switch with the
rest of the page.
Muted words on tinted controls and selected rows mix toward the app's
foreground to keep at least 4.5:1 contrast in both themes. Full foreground
lost because a smaller adjustment keeps the quieter text distinct.

**Group styles by what changes together.** The company story lives in
`src/styles/street.css`. The developer page sets the spacing between its
headline, invitation and apps in `src/styles/developer.css`. The interactive
window and its small phone example share `src/styles/launcher.css`. Keep
the common surfaces in `src/styles/app-themes.css` and override only the
colors an app needs. Check the opening, the selected app and its Markdown
file on a phone and a laptop, in both themes. A change to the typography
should leave the colors alone.
