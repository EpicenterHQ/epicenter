# Whispering's components

Whispering owns these components. They began as
[shadcn-svelte](https://www.shadcn-svelte.com/docs) source in the Vega style,
with a few shadcn-svelte-extras components and Whispering's own widgets, and
they are edited here like any other file in the app. Bits UI supplies the
behavior underneath. Updating Bits UI or the shadcn CLI does not refresh them.

Until 2026-12-06 they were a workspace package, `@epicenter/ui`. Whispering was
its only user, so the package boundary guarded nothing and cost every change a
second place to think about. Components nothing imported were deleted with it;
add one back from shadcn-svelte when a screen needs it.

Since 2026-12-09 the name `@epicenter/ui` belongs to the shared primitives
package in [`packages/ui`](../../../../../../packages/ui/README.md). Whispering
imports `@epicenter/ui/app.css` and `@epicenter/ui/quiet.css`, uses
`@epicenter/ui` for shared controls (`Button`, `IconButton`, `Input`,
`Textarea`, `Switch`, `Checkbox`, `Spinner`, `Toaster`, `cn`), and keeps only
Whispering-specific components (`Command`, `Dialog`, `ConfirmationDialog`,
`CopyButton`, `Progress`, `Alert`, `Sidebar`, etc.) in this folder.

## Usage

```svelte
<script lang="ts">
	import { Button, cn } from '@epicenter/ui';
</script>

<Button>Save</Button>
```

Each folder's `index.ts` is what the rest of the app imports. Inside this
folder, components import each other with relative paths.

## Styling

`src/app.css` owns the fonts, the colors under `:root` and `.dark`, and the
corner radius. `tailwind.css` here maps those variables to Tailwind names and
declares no colors; `shadcn-base.css` holds the data-state variants the
components use. Components own their utility classes.

Use existing variants and props first, then caller classes for layout that
belongs to one screen. Keep app data, persistence, and product policy out of
this folder.

## Choosing components

- Use `ConfirmationDialog` for reusable confirmations and `AlertDialog` for
  composed confirmations. Use `Dialog` for other overlays. Dialogs need
  accessible titles; use an `sr-only` title when the design already supplies
  the context.
- Use `Command` for filtered actions and search.
- Put Select options inside `Select.Group`, which owns their padding.
- Use `SectionHeader`, `InputGroup`, and `Sidebar` for sections, grouped
  controls, and navigation.
- Use `Empty` for empty, error, pending, or prompt states, `Spinner` for
  spinning affordances, and `Skeleton` for known content shapes.

### Tooltips

Place one `Tooltip.Provider` around the app's root content. It shares the
300 ms opening delay and 150 ms skip delay across controls. Nesting another
provider creates a separate hover group.

Use `IconButton` for an icon-only button. Its required `label` is both its
accessible name and its tooltip; `shortcut` adds a keyboard shortcut to the
tooltip. Buttons with visible words need no tooltip.

## Checking a change

For styling conflicts, inspect the component's `cn()` call and caller classes
at the rendered viewport and state. A responsive utility such as `sm:max-w-md`
can outrank an unprefixed override; use the matching variant when the caller
owns that width. Check the app at desktop and narrow widths, with the keyboard
and with long content.
