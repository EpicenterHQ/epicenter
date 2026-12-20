# TypeScript Project Conventions

Detailed examples for the baseline TypeScript rules used across Epicenter.

## Core Rules

- **Find the owner of a type.** A schema or function can already describe
  the shape a consumer needs.

  ```typescript
  // Good: imported from the owner package
  import type { User } from 'better-auth';

  // Good: derived from a runtime schema
  export const AuthUser = type({ id: 'string', email: 'string' });
  export type AuthUser = typeof AuthUser.infer;

  // Good: derived from a function or factory
  type TokenOptions = Parameters<typeof verifyAccessToken>[1];
  export type AuthClient = ReturnType<typeof createAuthClient>;
  ```

  Keep explicit named types when they are the real contract: public package API,
  protocol vocabulary, discriminated result unions, capability ports, or shapes
  implemented by more than one runtime. Prefer `satisfies` when an
  implementation should be checked against a contract while keeping inference
  pointed at the concrete value.

- **Compose types upward.** When several types you own subtract and replace the
  same field, a shared base can describe what stays the same.

  ```typescript
  // Bad: the same retype is subtracted and re-added in both types.
  type Connected =
    Omit<Workspace, 'tables'> & { tables: ConnectedTables };
  type ConnectedWithInfra =
    Omit<Workspace, 'tables'> & {
      tables: ConnectedTables;
      idb: Idb;
      wipe(): Promise<void>;
    };

  // Good: the owned base contains the fields both shapes share.
  type WorkspaceBase = { id: string };
  type Workspace = WorkspaceBase & { tables: WorkspaceTables };
  type Connected = WorkspaceBase & { tables: ConnectedTables };
  type ConnectedWithInfra = Connected & {
    idb: Idb;
    wipe(): Promise<void>;
  };
  ```

  `ConnectedWithInfra` extends `Connected`, so changing its table type
  happens in one place.

  A smaller base can also describe the operations left after a one-time step.

  ```typescript
  // Bad: the method returns its own type, so it chains forever and a second
  // call silently overwrites the first.
  type Builder = { step(x: Input): Builder };

  // The returned value has no step method. The original builder still does.
  type Base = { /* ...everything except step */ };
  type Builder = Base & { step(x: Input): Base };

  declare const builder: Builder;
  builder.step(a);          // ok
  builder.step(a).step(b);  // compile error: step is gone after the first call
  ```

- **Acronyms in camelCase**: Treat acronyms as single words, capitalizing only the first letter:

  ```typescript
  // Correct - acronyms as words
  parseUrl();
  defineKv();
  readJson();
  customerId;
  httpClient;

  // Incorrect - all-caps acronyms
  parseURL();
  defineKV();
  readJSON();
  customerID;
  HTTPClient;
  ```

  Exception: Match existing platform APIs (e.g., `XMLHttpRequest`).

- TypeScript can infer the narrowed type in
  `items.filter((x) => x !== undefined)`.

- Match the package's relative import extensions. Exporting a symbol at
  its declaration gives callers one path to its definition. A package
  entry point can re-export the public API.

- See [factory and method inputs](factory-function-composition.md#factory-and-method-inputs) for the distinction between dependencies and per-call inputs.

- **Keep useful return-type inference**: Let TypeScript infer private and inner return types. Annotate a public or recursive API when the annotation defines a real contract, makes the output clearer, or breaks circular inference. TypeScript documents [return-type inference](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#return-type-annotations); choosing which public shape to expose is a project design decision.

  ```typescript
  // The compiler infers number from both return paths.
  function parseCount(raw: string | null) {
	if (raw === null) return 0;
	return Number(raw);
  }
  ```

- For inferred factory output aliases, including curried, generic, and asynchronous factories, read [public factory types](factory-function-composition.md#derive-public-types-from-the-return-object). For shared contracts and their effect on inference and navigation, read [editor experience](editor-experience.md).
