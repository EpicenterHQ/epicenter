---
name: query-layer
description: "Connect a screen to Result-returning functions with Wellcrafted's `keyed`, `query` and `mutation` over TanStack Query. Use when editing createQuery, createMutation, keyed, query, mutation, runQuery, runMutation, a QueryClient or MutationCache, cache keys, or invalidation."
---

# Query layer

Use `query` only for reads TanStack can safely repeat. Use `mutation` for
writes, even when they return data.

```ts
const settings = createQuery(() => query(app.settings.read));
const saved = await runMutation(queryClient, mutation(app.settings.update), change);
```

In a home, import `connect`, `query` and `mutation` from `@epicenter/core/browser`.
`connect` keys each action. Use the same `query` for cache lookups because
it treats omitted input, `undefined` and `{}` alike.

Every browser action accepts `signal`. Only actions that report progress accept
`onUpdate`. When wrapping a read, forward its second argument so cancellation
reaches the action.

For other Result-returning functions, use `wellcrafted/query` and key them
once with `keyed(['recordings'], { list, remove })`. See Whispering's
`src/lib/queries.ts`. Always import `runQuery` and `runMutation` from
`wellcrafted/query`. Check the installed types for each helper's contract.

## A write goes through the client

Use `createMutation` for pending state or `runMutation` for a Result in a
handler. `mutateAsync` rejects with an untyped error.
Both Whispering and home pages invalidate queries through `MutationCache`.
A plain call like `app.settings.update(change)` skips pending state and
invalidation. Use it only when no screen depends on the change.

## Capture the submitted operation

Read the values a write uses in the handler, before it starts, and pass them
as its input. If someone presses Send in thread A and opens thread B while
the draft saves, the reply still belongs to thread A. Passing a live form, or
a callback that reads the editor later, changes which values the write uses.
