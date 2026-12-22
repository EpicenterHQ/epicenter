---
name: query-layer
description: "Connect a screen to Result-returning functions with Wellcrafted's `keyed`, `query` and `mutation` over TanStack Query. Use when editing createQuery, createMutation, keyed, query, mutation, runQuery, runMutation, a QueryClient or MutationCache, cache keys, invalidation, or optimistic updates."
---

# Query layer

A screen reaches data through a function that returns a Result and carries a
cache key. Where the screen uses the function, it says whether to watch it or
run it:

```ts
const settings = createQuery(() => query(app.settings.read));
const saved = await runMutation(queryClient, mutation(app.settings.update), change);
```

`keyed`, `query`, `mutation`, `runQuery` and `runMutation` come from
`wellcrafted/query` and are newer than what you remember. Read the comment on
each export in the installed types before relying on one.

A home's actions arrive keyed: `connect` from `@epicenter/core/browser` names
each one, so pass it straight to `query` or `mutation`. A home's page takes
those two from `@epicenter/core/browser` as well, whose `query` caches a
left-out input as the `{}` it sends. Any other function gets its key once,
from `keyed(['recordings'], { list, remove })`. Whispering's
`src/lib/queries.ts` is the worked example.

## A write goes through the client

A plain call such as `app.settings.update(change)` returns its Result and
skips TanStack: no pending state, and nothing on screen refreshes. Run a write
with `mutation`, through `createMutation` or `runMutation`. `runMutation`
hands back a Result, which keeps a handler linear; `mutateAsync` rejects
with an error TypeScript cannot type. Call a function plainly only when
nothing on screen shows its data.

Whispering's client and a home's page already refresh every read after any
write, through one `MutationCache` rule, so a write there needs no
invalidation of its own. Other behavior goes where it applies: spread options
for one use, as in `{ ...query(app.keys.has, origin), enabled: !!origin }`,
and set client defaults by key for a function or a group, as in
`setQueryDefaults(app.needs.list.key, { staleTime: 0 })`. Writes that must
not overtake each other share a `scope`, set the same way. A function's `key`
covers every input; `query(fn, input).queryKey` is one entry, typed for
`getQueryData` and `setQueryData`.

To show a change before it lands, render the pending mutation's `variables`.
Writing the cache early means restoring a snapshot on failure, which can undo
a newer edit.

## Capture the submitted operation

Read the values a write uses in the handler, before it starts, and pass them
as its input. If someone presses Send in thread A and opens thread B while
the draft saves, the reply still belongs to thread A. Passing a live form, or
a callback that reads the editor later, changes which values the write uses.

Read [mutation lifecycle](references/mutation-lifecycle.md) when work must
survive an unmount, a reset or a second submission.
