---
name: epicenter-query
description: "Connect Epicenter screens to actions through TanStack Query. Use when wiring a home page with @epicenter/core/browser or changing reads, writes, cancellation, progress or cache refresh in an Epicenter app."
---

# Epicenter Query

In a home, `connect` already keys each action. Use Core's `query` for both
observation and cache lookups so omitted input, `undefined` and `{}` share one entry.

```ts
// apps/tasks/ui/main.ts
import { connect, mutation, query } from '@epicenter/core/browser';
import { createMutation, createQuery } from '@tanstack/svelte-query';
import type home from '../../../epicenter.ts';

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
