# Component system

In this library, Whispering owns its components, copied from shadcn-svelte.
In an Epicenter home, apps own none: they build from `@epicenter/ui`, as
ui-design's "Which component system" says. For Whispering's
catalog, imports, loading and empty states, and tooltip API, read
[Whispering's components guide](../../../../apps/whispering/src/lib/components/ui/README.md).

## Exceptions to the checklist

- Standard-scale type and spacing that set a reading hierarchy are composition,
  not clutter. Keep their purpose when removing wrappers or overrides.
- An arbitrary value or custom color can stay when it owns precise geometry,
  data visualization, or a third-party constraint the theme cannot express.
  Name the reason. If it repeats, make it a token or a component variant.
- A theme-level color change and a per-component override have different
  owners. Inspect the theme before collapsing either.

## Promoting a piece

Move a piece into the app's own components when it is stable and either
several screens need it or it owns an accessibility or interaction contract
that should not be rebuilt in each place. Don't promote for reuse that hasn't
happened yet. Follow that folder's guide for imports and variants.
