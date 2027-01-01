---
name: epicenter-query
description: "Connect Epicenter screens to actions through TanStack Query. Use when wiring a home page with @epicenter/core/browser or changing reads, writes, cancellation, progress or cache refresh in an Epicenter app."
---

# Epicenter Query

In a home, `connect` already keys each action. Use Wellcrafted's `query` for both
observation and cache lookups. Omit input for a no-argument read everywhere:
`query(tasks.list)` and `query(tasks.list, {})` have different keys. Send files
through a mutation or direct call; a JSON cache key cannot identify a recording.

```ts
// ui/tasks/src/App.svelte
import { connect } from '@epicenter/core/browser';
import { mutation, query } from 'wellcrafted/query';
import { createMutation, createQuery } from '@tanstack/svelte-query';
import type home from '#epicenter';

const { tasks } = connect<typeof home>();
const list = createQuery(() => query(tasks.list));
const add = createMutation(() => mutation(tasks.add));
```

TanStack can repeat a read. Run writes through a mutation even when they
return data. Use `createMutation` for pending state or `runMutation` from
`wellcrafted/query` for a Result in a handler. A direct `tasks.add(input)`
skips the client's refresh rule. Check the client's `MutationCache.onSettled`
before adding invalidation to a screen.

Pass the submitted values as mutation input. If the user presses Send in
thread A and opens thread B while the draft saves, the reply belongs to A.

Forward the second argument when wrapping a browser action. It carries
`signal` for cancellation and, on actions that report progress, `onUpdate`.

Outside a home, key service functions once with `keyed` from `wellcrafted/query`.
See `apps/whispering/src/lib/queries.ts`.
