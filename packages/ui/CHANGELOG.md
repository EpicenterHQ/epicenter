# Changelog

Each version of `@epicenter/ui` on npm, newest first. A version that makes an
app change something to keep working raises the middle number; those changes
are listed first, under **Changes you must make**. Each version is tagged
`@epicenter/ui@<version>` at the commit it was packed from.

## 0.5.0 (2026-12-09)

**Changes you must make**

- The three themes are gone: `themes/plain.css`, `themes/paper.css` and
  `themes/coloured.css`. An app's stylesheet imports
  `@epicenter/ui/theme.css` and sets `--hue` (0 to 360), `--tint` (0 to 1),
  `--primary` and `--primary-foreground`; the package derives every surface
  colour from them in light and dark.
- `Filters`, the chips above a list, is gone.

**Added**

- `Sidebar` and `SidebarButton`, the level above a screen: a column when the
  window is wide, a modal sheet behind a menu button when it is narrow.

**Changed**

- The package ships built JavaScript, Svelte components and type
  declarations in `dist/`. A Vite app works with its default settings: no
  `optimizeDeps.exclude`, and no `allowImportingTsExtensions` for
  `svelte-check`.
- A pick in the Sidebar's sheet puts focus on the list beside it; a tap on the
  dark part gives focus back to the menu button; a panel opened inside the
  sheet is not clipped by it.

## 0.4.0 (2026-12-09)

The first release of Epicenter's shared parts under this name: the controls,
the List, Stream, Page and Bar blocks, and three themes, for Svelte 5 and
Tailwind 4. Versions 0.1.0 and 0.3.0 were an earlier, unrelated package,
since removed from npm.
