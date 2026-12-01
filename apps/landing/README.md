# Epicenter website

This Astro app builds the homepage at [epicenter.so](https://epicenter.so/).
From the repository root, run `bun install` and `bun dev:landing` to work on it,
or `bun run --cwd apps/landing build` to generate `apps/landing/dist/`.

Pull requests get a Worker preview. A merge to main deploys the build to
[the landing Worker](https://landing.epicenter.workers.dev/). The public domain
is attached to a separate Cloudflare Pages project named `epicenter`, published
by direct upload.

Do not upload this build to Pages. Pages keeps serving deleted pages for up to a
week, and a build without a worker that answers 404 brings the retired Mail
pages back. The plan is for the Worker to serve epicenter.so instead.

## Decisions

**Every page uses `BaseLayout`, which brings the header and the saved theme.**
The site opens light, and the switch saves `light` or `dark` under `theme` in
`localStorage`. `theme-script.astro` sets the `.dark` class in `<head>`, before
the page paints. `mode-watcher`, which shadcn-svelte uses, would do the same but
ships a Svelte runtime to pages that otherwise need none. Following the system
setting lost because the site should look the same on a first visit everywhere.

**Pages take their colors from `styles/site.css`.** It replaces the shared blue
tokens with the logo's black, gray and white, so a page that uses tokens works in
both themes. Colors written into a page lost because each one needs its own dark
version. The bike log demo is the exception: it looks the same in both themes.
