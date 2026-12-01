# Epicenter website

This Astro app builds the homepage at [epicenter.so](https://epicenter.so/).
From the repository root, run `bun install` and `bun dev:landing` to work on it,
or `bun run --cwd apps/landing build` to generate `apps/landing/dist/`.

Pull requests get a Worker preview. A merge to main deploys the build to
[the landing Worker](https://landing.epicenter.workers.dev/). The public domain
is attached to a separate Cloudflare Pages project named `epicenter`, published
by direct upload.

To publish, build, then copy three things into `dist/`: `pages/_worker.js` and
`pages/_routes.json`, and the archived first homepage, which lives only on the
public site (`/archive/index-v1/` and `/_astro/BaseLayout.Ddf0T65S.css`). Upload
to a preview branch, check it, then upload the same folder to `main`:

```sh
bunx wrangler pages deploy dist --project-name epicenter --branch <preview or main>
```

The worker answers 404 for `/mail/` and `/archive/mail-privacy/`. Both pages are
retired, but Cloudflare served their old HTML from a static-only upload even
after a cache purge. Check that both return 404 after publishing.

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
