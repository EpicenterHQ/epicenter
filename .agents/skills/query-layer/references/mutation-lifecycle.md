# Mutation lifecycle

Use this reference when completion work must survive overlapping submissions,
an observer reset or unmount, or when callback ordering or cached input matters.
[Query-layer](../SKILL.md) owns what a write takes as input and how reads
refresh.

## Callback lifetime and timing

Place completion work according to which executions and lifetime it belongs to:

- Current-interaction UI reactions can use `mutate(input, { onSuccess,
  onError })`. These callbacks require a subscribed observer and belong to its
  latest call; they may be skipped after unmount, `reset()`, or a newer call.
- Per-execution work belongs in the function, its mutation options, or after
  that call's `runMutation`, whose Result arrives whether or not the component
  is still there. For overlapping submissions, each `await runMutation(...)`
  handles its own outcome, including essential failure recovery.
- Required persistence cleanup stays with its owner when a component can
  unmount. Promise continuations and mutation-option callbacks can still run
  after the component goes away; guard mounted UI work where that matters.
  They do not make a request durable across closing the page.

TanStack awaits mutation-option callback promises before completing the
mutation; second-argument `mutate` callback return values are ignored. Use
`onSuccess` or `onSettled` for the required phase; success-only work in
`onSettled` must check its error argument. An awaited refresh
keeps the mutation pending until the active reads settle.

Moving a handler into markup does not change which execution owns its work.
Preserve submitted values, IDs, and request-local abort controllers. Use current
shared state when applying the result.

The upstream [consecutive mutations guide](https://tanstack.com/query/latest/docs/framework/react/guides/mutations#consecutive-mutations)
describes observer callback behavior. Framework adapters share query-core;
check its installed `mutationObserver.ts` and `mutation.ts` for deciding details.

## Pending controls and admission

A mutation observer tracks its latest call. If a row and a shortcut can
both start the same operation, either one can be busy while the other's
observer is idle.

Two submit events can arrive before the button renders as disabled. When
the operation must accept only one, check its existing owner synchronously.
A handler can check
`queryClient.isMutating({ mutationKey: fn.key, exact: true })` before dispatch if
every pending execution with that key should block this one. Scope the check
to the record when distinct records can proceed independently.

## Retained variables

Mutations keep submitted variables and outcomes in their runtime cache until
entries are removed. Completing, submitting again, or calling `reset()` does
not erase earlier entries. Cache-wide callbacks, devtools, and persisters can
inspect this state. Establish stricter sensitive-value retention requirements
at the app, query, or service boundary, without replacing value snapshots with
live DOM references or promising secret erasure from a form reset. Whispering
sets `gcTime: 0` on the writes that take an API key, so the typed key goes
once nothing observes the write.
