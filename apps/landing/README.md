# Epicenter website

This Astro app builds the homepage at [epicenter.so](https://epicenter.so/).
From the repository root, run `bun install` and `bun dev:landing` to work on it,
or `bun run --cwd apps/landing build` to generate `apps/landing/dist/`.

Pull requests get a Worker preview. A merge to main deploys the build to
[the landing Worker](https://landing.epicenter.workers.dev/). The public domain
is attached to a separate Cloudflare Pages project named `epicenter`, published
by direct upload. That deployment also serves the Mail verification page,
its privacy disclosures, and the archive.

To publish a homepage change, start with the current Pages assets and overlay
the new homepage and the assets it references. The Pages copy of `/privacy`
includes the Mail disclosure, and the homepage sends analytics through
`proxy.epicenter.so`. Keep both when preparing the upload. The Worker build
has a different privacy page and sends analytics directly to PostHog.

Before publishing the Pages preview, check `/`, `/whispering`, `/blog`,
`/terms`, `/mail`, and `/privacy`. Confirm that the Mail page and disclosure
are present and that the homepage still uses the proxy.
