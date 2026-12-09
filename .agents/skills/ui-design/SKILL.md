---
name: ui-design
description: Design and review Epicenter interfaces while collapsing local UI primitives into the established component system. Use when co-designing, exploring comparable apps, turning a feature idea into Svelte UI, or changing an app's own components, not for a tiny CSS repair.
metadata:
  author: epicenter
  version: '1.0'
license: Complete terms in LICENSE.txt
---

# UI design

Build screens from the app's own components and theme instead of hand-made
markup and one-off styles.

Before writing markup or styles, ask whether a component, one of its variants,
or a theme token already does it. These usually mean yes:

- a wrapper `div` whose only job is carrying classes
- a hex, RGB or palette color where a theme token fits
- an arbitrary Tailwind value such as `text-[11px]`
- the same class bundle copied across screens

When something does, use it and delete the local version. Don't carry the old
classes over line by line.

Keep a custom piece only when it carries something the person needs, such as
app-specific data, precise layout or a chart, and you can say what it is. When
several screens need the same piece, make it one of the app's components.

## Which component system

Two exist, and the folder decides which:

- **An Epicenter home** (a folder with `apps/` and an `epicenter.ts`): every
  app builds from `@epicenter/ui`, imported as `import { … } from '@epicenter/ui'`.
  First name the screen's archetype, then put its blocks together as
  [`packages/ui/README.md`](../../../packages/ui/README.md) describes: **Records**, things you look after, is
  List + Page + Bar; **Conversations**, things you answer, is List + Stream +
  Bar; **Feed**, things you read, is a Stream. `Panes` arranges them. Copy
  the shape of an app already built that way. Never copy shadcn-svelte
  components into an app. A part the package lacks is added to `packages/ui` once, with
  a Decision in its README, and not built in the app.
- **This library**: Whispering owns its copied components in
  `src/lib/components/ui`, as
  [references/component-system.md](references/component-system.md) says.

## Theme tokens

Change colors through theme tokens. Before changing a token, check who uses it:
in shadcn, `--accent` also colors hover and other interactive surfaces.

## Agent interactions

When they fit the work, consult shadcn-svelte's
[Trace](https://www.shadcn-svelte.com/docs/components/trace),
[Code Block](https://www.shadcn-svelte.com/docs/components/code-block),
[Questionnaire](https://www.shadcn-svelte.com/docs/components/questionnaire), and
[AI Elements](https://www.shadcn-svelte.com/docs/ai-elements).
Verify local exports and current upstream source and dependencies before
adopting one; follow the component-system guide for its source ownership.

## Buttons And Tooltips

A tooltip never carries meaning. A phone has no hover, and the phone is one of
the screens every view serves, so text that only a tooltip shows is text a
phone never shows.

- A button with words is a `Button` and has no tooltip; its words are its name.
- A button with only an icon is an `IconButton`, whose required `label` is its
  accessible name and the tooltip a pointer that can hover shows. Use an icon
  alone only when the icon reads without the label (close, add, search,
  settings, theme); otherwise give the button words.
- A tooltip may add a keyboard shortcut (`IconButton`'s `shortcut`), since
  shortcuts exist only where hover does.
- A toggle keeps one label and states its state with `aria-pressed`: "Pin",
  pressed or not, never "Pin" and "Unpin".
- What a button sends, deletes, or costs, and why it is disabled, goes in
  visible text beside it or in its confirmation, never in a tooltip.

## References

- Read [references/direction-discovery.md](references/direction-discovery.md)
  when the user wants to co-design, compare directions, or turn a rough UI idea
  into a buildable surface.
- Read [references/comparable-apps.md](references/comparable-apps.md) when the
  design question depends on category fit or what other apps do.
- Read [references/component-system.md](references/component-system.md) when a
  custom piece's owner is unclear or a value outside the theme seems needed.
- Read [references/anti-slop-tells.md](references/anti-slop-tells.md) for public,
  marketing, docs, portfolio-like, or highly polished work where templated output
  is a material risk.
- Read [references/verification.md](references/verification.md) after
  implementing any visible or interactive change, including a small CSS fix,
  and when deciding what to report about a check you could not run.
- Read [references/preflight.md](references/preflight.md) before final handoff or
  committing any visible UI change. Report only failures or intentional exceptions.
