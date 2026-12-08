---
name: svelte
description: Apply Epicenter’s Svelte 5 patterns for runes, components, lifecycles, and input ownership. Use when editing `.svelte`, `.svelte.ts`, or Svelte UI state.
---

# Svelte Guidelines

Use Svelte's ownership, reactivity, and lifecycle rules to carry the intended design through its components.

## Where the truth lives

Every piece of state has one place where its truth lives. Find that place
instead of making a copy; extra state usually means a copy.

1. **Outside the app** (server, disk, window): subscribe to it, don't copy it.
   Use TanStack Query for requests: `createQuery` for reads the UI shows, and
   `createMutation` when the UI follows an operation's progress; a final toast
   alone can use direct `await`. See [query-layer](../query-layer/SKILL.md).
   Use `createSubscriber` from `svelte/reactivity` for event sources.
2. **Shared across the app** (preferences, session): one module that every
   reader imports. See [product state modules](references/lifecycle-and-reactivity.md#product-state-modules).
3. **Inside an element or component** (open state, typed text): leave it there,
   and read it only when you need it. Bind when the app must watch or control
   it. Never move it into a weaker element just to drop state. See
   [input ownership](references/input-ownership.md).
4. **Computed from other values**: `$derived`.
5. **Nowhere else** (selection, search, undo): this is what `$state` is for.

Judge a change by what the app must keep in sync and what the person can still
do, not by how many runes are left.

## Handlers

Inline the handler when you have to jump to another function just to find the call it makes. A guard or a few submission steps can stay beside the control. Keep a name when it explains parsing, persistence, a shared rule, a sequence with its own failure handling, or preserves identity that a consumer observes. Preserve evaluation timing, including `tick()` boundaries, and callback lifetime when moving code. See [single-use functions and aliases](references/component-ui-patterns.md#single-use-functions-and-aliases) and [callback lifetime and timing](../query-layer/references/mutation-lifecycle.md#callback-lifetime-and-timing).

## Svelte 5 Baseline

- Use `$state` for reactive in-place updates and `$state.raw` for replace-only values. Reach for raw state when the deep proxy buys reactivity you never use, such as a replace-only persisted store whose value is serialized or compared by reference. See [raw, snapshot and freezing](references/input-ownership.md#raw-snapshot-and-freezing) for proxy and submission boundaries.
- Treat `$effect` as a browser-only escape hatch for DOM integration, analytics, subscriptions, and external systems. A returned cleanup runs before the effect re-runs and when the component is destroyed.
- Props can change. Compute changing values with `$derived` or read the prop directly where used. Read [lifecycle and reactivity](references/lifecycle-and-reactivity.md).
- Treat props as parent-owned by default. Use callback props for commands and `$bindable` only for intentional two-way APIs such as UI wrappers, `bind:value`, `bind:open`, and `bind:ref`. Prefer `bind:value={get, set}` over paired read/write props on controlled inputs; see [function bindings](references/component-ui-patterns.md#function-bindings-for-transformed-values).
- Prefer snippets and `{@render}` over slots for new Svelte 5 code. Type exposed snippet props with `Snippet` from `svelte`; use tuple parameters such as `Snippet<[Row]>`.
- Avoid legacy patterns in runes-mode code: `$:` declarations, `export let`, `on:click`, `<slot>`, `<svelte:component>`, `<svelte:self>`, `beforeUpdate`, `afterUpdate`, and `createEventDispatcher`.
- Use event attributes and callback props: `onclick={...}`, `onkeydown={...}`, and `onSelect={() => ...}` style props. Do not add `on:` directives or dispatch component events in new runes-mode code.

## Project patterns

- Keep template locals when deferred callbacks need type narrowing or consumers share a useful computation. See [template locals](references/component-ui-patterns.md#template-locals-narrow-reactive-values-before-use).
- When a view and its disposable resource share an identity and lifetime, let `{#key}` or `{#if}` own their mount and unmount. Preserve an outer owner for state that must survive a resource change. When an identity change should reset a control, key only that owner; keep surrounding navigation outside the key so its focused controls survive. Read [lifecycle and reactivity](references/lifecycle-and-reactivity.md) for setup phase and cleanup.
- Prefer `satisfies Record` for exhaustive finite mappings to labels, icons, or other constant values. Use branching for conditions, computations, different markup, or variant-specific fields.
- Use `SvelteMap` for reactive keyed data and `SvelteSet` for reactive membership; use plain maps and sets for imperative-only reads. See [reactive collections](references/lifecycle-and-reactivity.md#reactive-collections) for value reactivity and stable projections.
- For new reusable DOM behavior on elements, prefer `{@attach}` attachments over new `use:` actions. Keep `use:` for existing code or libraries that only expose actions.
- For string attributes that combine plain text with expressions, use Svelte quoted interpolation (`label="Loading {name}"`, `href="/users/{id}"`) instead of a JavaScript template literal attribute. Keep expression attributes for non-string values, callbacks, objects, booleans, and cases where the entire attribute is a computed JavaScript expression.
- Keep simple component props inline. Use named `Props` only when a wrapper, generic relationship, exported contract, or native DOM type composition earns it. Push large view-mode branches into focused child components. Read [component and UI patterns](references/component-ui-patterns.md).

## Where to look things up

- When Svelte behavior affects correctness (runes, lifecycle, snippets,
  templates), check the [Svelte docs](https://svelte.dev/docs/svelte) or the
  installed source rather than memory. DeepWiki on `sveltejs/svelte`,
  `sveltejs/kit` or `huntabyte/shadcn-svelte` is a good first orientation.
- [query-layer](../query-layer/SKILL.md) for queries, mutations and their
  callbacks; [mutation examples](references/mutation-examples.md) for complete
  async buttons and when an interaction needs a mutation.
- [error-handling](../error-handling/SKILL.md) for Results and how failures
  reach a person; [styling](../styling/SKILL.md) for CSS and Tailwind;
  [ui-design](../ui-design/SKILL.md) for components, and its
  [verification](../ui-design/references/verification.md) for checking a
  visible change.
- [Lifecycle and reactivity](references/lifecycle-and-reactivity.md) for keyed
  resources, readiness promises, cleanup, reactive collections and state
  modules.
- [Input ownership](references/input-ownership.md) for controls, drafts,
  commit-on-blur and submission.
- [Component and UI patterns](references/component-ui-patterns.md) for props,
  bindings, snippets, attachments, dialogs, view boundaries and template
  gotchas.
