---
name: styling
description: 'Write CSS and Tailwind for Epicenter''s Svelte UI and check the rendered result: cn(), flex layouts, scroll and overflow fixes, disabled states, and primitive overrides. Use when styling UI, fixing CSS, adding classes, correcting scrolling or overflow, or changing Tailwind utilities.'
metadata:
  author: epicenter
  version: '1.0'
---

# Styling Guidelines

When styling depends on shadcn-svelte structure, class merging, variants, Bits UI
composition, or local wrapper behavior, read
[`@epicenter/ui`'s README](../../../packages/ui/README.md) for how its parts
are built. Ordinary Tailwind utilities need no external lookup.

## Look at the result

A styling change is done when you have seen it render. Run the app with the
change, capture a screenshot of the affected view where the problem showed (for
overflow, the narrow width and the longest realistic content), and look at it.
Recheck after each adjustment. Follow
[ui-design's verification reference](../ui-design/references/verification.md)
for choosing views, desktop-only surfaces, and reporting a view you could not
check.

## Minimize Wrapper Elements

Avoid creating unnecessary wrapper divs. If classes can be applied directly to an existing semantic element with the same outcome, prefer that approach.

### Good (Direct Application)

```svelte
<main class="flex-1 mx-auto max-w-7xl">
	{@render children()}
</main>
```

### Avoid (Unnecessary Wrapper)

```svelte
<main class="flex-1">
	<div class="mx-auto max-w-7xl">
		{@render children()}
	</div>
</main>
```

This principle applies to all elements where the styling doesn't conflict with the element's semantic purpose or create layout issues.

## Tailwind Best Practices

- Use the project's `cn()` when class overrides need merging
- Prefer utility classes over custom CSS for local layout and state
- Prefer shared scale and semantic-token utilities over arbitrary bracketed values and raw colors
- Use `tailwind-variants` for component variant systems
- Follow the `background`/`foreground` convention for colors
- Leverage CSS variables for theme consistency

## Shared Primitive Overrides

When styling one of the shared parts, read [`@epicenter/ui`'s README](../../../packages/ui/README.md) and its Decisions. Tailwind classes on shared primitives should usually express parent layout or product state, not redefine the primitive's visual budget.

Good primitive overrides:

```svelte
<Item.Button size="sm" class="w-full justify-start text-left" />
```

Suspicious primitive overrides:

```svelte
<Item.Button size="sm" class="gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent/50" />
```

If an override repeats size, density, radius, gap, padding, typography, hover, focus, or transition classes, ask whether the primitive needs a size, variant, or semantic wrapper instead.

## Disabled states

Native `disabled` tells the browser and assistive technology that a button
is unavailable. If shortcuts or other controls can start the same work,
enforce any limit on concurrent calls where those paths meet.

```svelte
<!-- The button disables itself when count is 0 -->
<button
  class="group enabled:cursor-pointer enabled:hover:opacity-80"
  disabled={item.count === 0}
  onclick={toggle}
>
  {item.label} ({item.count})
  <ChevronIcon class="group-disabled:invisible" />
</button>
```

## Flex Column Scroll Trap

Which element should scroll? Check what bounds its height and whether its
ancestors can shrink. A child sized to the full column may leave no room
for the header. Here the list gets the remaining space.

```svelte
<main class="flex h-full flex-col">
  <header class="shrink-0">…</header>
  <div class="min-h-0 flex-1 overflow-y-auto">…</div>
</main>
```

Try the longest content in a short viewport. Check that the last item is
reachable and the header stays visible.
