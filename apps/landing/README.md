# Epicenter website

This Astro app builds the homepage at [epicenter.so](https://epicenter.so/).
From the repository root, run `bun install` and `bun dev:landing` to work on it,
or `bun run --cwd apps/landing build` to generate `apps/landing/dist/`.

Pull requests get a Worker preview. A merge to main deploys the build to
[the landing Worker](https://landing.epicenter.workers.dev/). The public domain
is attached to a separate Cloudflare Pages project named `epicenter`, published
by direct upload.

To publish, build `apps/landing/dist/` and upload it to a preview branch from a
folder outside this app, so Wrangler does not read the Worker's
`wrangler.jsonc`. Check the preview, then upload the same build to `main`:

```sh
wrangler pages deploy <dist> --project-name epicenter --branch <preview or main>
```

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
