---
name: typescript
description: "Design TypeScript APIs the way Epicenter does: judged from the call site, with types inferred from the code that owns them. Use when writing or reviewing TypeScript, designing a function or factory API, or deciding where a type or contract belongs."
---

# TypeScript

The implementation is the source of truth, and types derive downward from it.
Write a factory function, let TypeScript infer what it returns, and derive the
exported type from the factory. Nothing is written twice, so nothing drifts.

```ts
export function createMailbox() { /* ... */ }
export type Mailbox = ReturnType<typeof createMailbox>;
```

The same choice keeps the editor direct. Autocomplete offers what the object
really has, hover shows the documentation written on the real method, and Go
to Definition lands on the code that runs. A hand-written return type, an
annotation, a wrapper or a re-export puts another layer between the caller
and that code. Add one only when it earns the extra hop.

## Conventions

Declare types with `type`. In a factory, private state lives in the closure
and the returned object is the public API. Expose a live or computed value as
a method named for what it answers (`items()`, `isLocked()`), and plain data
as a property.

## Contracts

Before designing an object or a type, check whether the web platform already
has one. `File`, `Request`, `Response`, `URL`, `FormData` and `AbortSignal`
were designed for these jobs, and every caller already knows them.

Write a type by hand when it is a contract with a meaning of its own, such as
one that several implementations must meet. Check a value against it where
the value is used, with `satisfies`, which verifies the fit and keeps the
full inferred type:

```ts
const mailbox = createMailbox() satisfies Port;
```
