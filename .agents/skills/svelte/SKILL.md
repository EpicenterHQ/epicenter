---
name: svelte
description: "Write Svelte 5 the way Epicenter does: runes only, one owner for each value, the component tree owning lifetimes, and code written inline where it's used once. Use when editing `.svelte`, `.svelte.ts`, or Svelte UI state."
---

# Svelte

The svelte skill carries the choices Epicenter makes where good Svelte 5
developers could differ: one owner for each value, the component tree owning
lifetimes, and code written inline where it's used once.

Write runes, always. Svelte 5 still compiles stores and the `$name` prefix
that reads them, so nothing will stop you. Don't import `svelte/store`;
shared state is a `.svelte.ts` module built on runes. For how Svelte itself
behaves, read the docs over memory:
[svelte.dev/llms.txt](https://svelte.dev/llms.txt) indexes them, and any docs
page returns Markdown with `.md` appended.

## One owner for each value

Reach for `$state` last. Most of what a component shows already lives
somewhere else. What comes from a server or an action is a
[query](../query-layer/SKILL.md). What lives locally and changes on its own,
such as IndexedDB, a Yjs document or the window, gets a `.svelte.ts` module
that wraps the source with `createSubscriber`, so every read tracks the
source and nothing is copied. What the parent decided is a prop. What follows
from any of these is a `$derived`. That leaves `$state` for what only this
piece of UI knows, such as whether a dialog is open.

An effect that writes state is the sign of a copy: two owners, and code to
keep them agreeing. Go back to the first owner. Loading is the common case:
missing data can't say whether a read is pending, failed or empty, so ask the
query or promise that knows.

Derive from the owner of the fact, not from a neighbor that happens to agree.
Whether a note can be restored comes from its `deletedAt`, not from which
list is open.

Props belong to the parent. A child that wants something done, such as
archive, rename or save, calls a callback prop. `$bindable` is for what an
input or dialog itself holds, such as `value`, `open` or `ref`, and never a
way to quiet an ownership warning. Where a wrapper would take a value and a
change callback, use a function binding:
`bind:value={() => draft.text, (text) => draft.inputText(text)}` reads from
the owner and writes through its operation.

For a complete button that runs a mutation, see
[mutation examples](references/mutation-examples.md).

## The tree owns lifetimes

Svelte creates and destroys whatever sits inside `{#if}` and `{#key}`. Which
note, recording or account a view shows usually comes from the route. Key the
view on that id, so going to another one destroys the view and builds a new
one. No router does that for you when only the id changes. The child opens
what it needs once and closes it in `onDestroy`. Don't write an effect that
swaps a nullable handle inside a living component.

Waiting works the same way: `{#await}` renders pending, ready and failed from
the promise itself, so don't copy it into an `isLoaded` flag.

## Inline what's used once

Don't make a reader jump to another function to learn what a button does. If
a handler is used once, write it inline in the template, not as a function in
the `<script>` block, even when it has a guard and a few steps. Props types
go inline in `$props()` the same way. So does a `$derived` that only renames
something: read `session.current` where it's used.

Keep a named function when more than one place uses it, or when it does
enough to need a comment, such as parsing or saving with error handling. A
`handleSelect` that only calls `goto` goes inline.
