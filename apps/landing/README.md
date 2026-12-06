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

**www.epicenter.so redirects in Cloudflare, not in this Worker.** A Redirect
Rule on the epicenter.so zone, "Redirect www to epicenter.so", sends every
`https://www.*` request to the same path and query on epicenter.so with a 301.
A proxied `www` A record to `192.0.2.1`, an address that is never reached,
lets that rule see the requests. Serving www from the Worker would need a
script in front of static assets for one redirect; the rule needs none.

**The site is static HTML with one layout.** `BaseLayout` brings the header, the
footer and the saved theme. It uses no UI framework, Tailwind or shared component
package, because every page is text, links and one small demo. Add one when a
page needs it.

**A page stays only if someone needs it.** `/whispering/` is where the released
app and the old Whispering domains send people. The blog, logo, privacy and
terms pages had no such reader, so they are gone; Git keeps them.

**The site opens light and remembers the switch.** It saves `light` or `dark`
under `theme` in `localStorage`, and `theme-script.astro` sets `.dark` before the
page paints. `mode-watcher`, which shadcn-svelte uses, lost because it ships a
Svelte runtime.

**There is no analytics, and no privacy or terms page.** The site collects
nothing, so a privacy page would have nothing to say, and the AGPL already
grants use of the code without warranty. GitHub's download counts are the only
usage numbers. Analytics lost because it needs a server and a promise someone
must keep true.

**Raised means press me.** A button (`.cta`) is the logo's disc stretched into
a pill, standing 4px above a copy of itself in the logo's gray. It lifts 2 on
hover and presses flat onto its copy. Each page's main button is `.cta.tall`,
two steps; a side door is `.cta.quiet`, gray. The theme switch has no face: it
shows a footprint on hover and sinks 2 while pressed. The bike log's window
stands on one copy, once, as the most important thing on the page. These are
the rules the personal apps in a home follow, written here in plain CSS
because this site has no component package. Underlined text links lost for
actions: nothing said they could be pressed.

**Pages take their colors from `styles/site.css`.** The bike log demo is the
exception: it looks the same in both themes.
