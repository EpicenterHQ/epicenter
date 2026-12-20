# Factory function composition

## Factory and method inputs

What stays the same across calls? A mailbox can keep its connection while
each search supplies its own text. Several dependencies can be easier to
recognize by name.

```typescript
const mailbox = connectMailbox(connection);
const search = createSearch({ mailbox, index, rank });
await search.find({ text: 'hello' });
```

Keep resource configuration where the resource is created. A caller that
already has a connection can pass it along without knowing how to open it.

This complete in-memory example captures one map and one search default:

```typescript
type Message = { id: string; body: string };

export function createMailbox(
	{ messages }: { messages: Map<string, Message> },
	{ limit = 20 } = {},
) {
	return {
		get(id: string) {
			return messages.get(id);
		},
		search({ text }: { text: string }) {
			return [...messages.values()]
				.filter((message) => message.body.includes(text))
				.slice(0, limit);
		},
	};
}

export type Mailbox = ReturnType<typeof createMailbox>;

const messages = new Map([
	['m1', { id: 'm1', body: 'hello' }],
	['m2', { id: 'm2', body: 'goodbye' }],
]);
const mailbox = createMailbox({ messages }, { limit: 10 });
mailbox.get('m1'); // { id: 'm1', body: 'hello' }
mailbox.search({ text: 'hello' }); // the first message
```

The factory already has the map. Its methods use it directly. Avoid moving
their bodies into helpers that require the same dependencies passed again.
Extract a function when it names useful shared work or an independently
useful operation. Pure data transformations can remain standalone functions.

## Sharing a private operation

Both methods below update the same count. Returning `increment` lets a
caller use the same operation as `incrementTwice`.

```typescript
function createCounter({ initial = 0, step = 1 } = {}) {
	// Instance setup
	let count = initial;

	// Internal functions
	const increment = () => {
		count += step;
		return count;
	};

	// Public API
	return {
		value() {
			return count;
		},
		increment,
		incrementTwice() {
			increment();
			return increment();
		},
	};
}
```

The two methods still share `count` when passed separately as callbacks.

```typescript
const { value, incrementTwice } = createCounter({ step: 2 });
incrementTwice(); // 4
value(); // 4
```

## Derive public types from the return object

When an exported type is exactly the handle returned by one factory, derive
it from the implementation. The mailbox example uses `ReturnType`.
TypeScript's [utility types](https://www.typescriptlang.org/docs/handbook/utility-types.html)
also cover generic and asynchronous factories.

| Factory shape | Output type |
| --- | --- |
| Ordinary | `ReturnType<typeof createThing>` |
| Generic | `ReturnType<typeof createThing<TActions>>` |
| Curried | `ReturnType<ReturnType<typeof createThing>>` |
| Asynchronous | `Awaited<ReturnType<typeof openThing>>` |

If the public type is a nested slice of a result, use a focused inference
helper rather than forcing the whole return shape into that name. Keep writable
internals private and expose read methods before deriving the public type.
Existing getters and upstream protocols remain contracts until an authorized redesign.

When a caller selects a handle, check the returned objects. Their factories
can take different inputs. When the caller selects a factory and calls it,
check that the factories accept the arguments the caller supplies. See
[`satisfies` at the composition boundary](satisfies-at-the-composition-boundary.md)
for both cases and [editor experience](editor-experience.md) for when to
publish a uniform type.

Read [method documentation and sibling calls](method-documentation-and-sibling-calls.md)
for JSDoc behavior and receiver requirements in existing APIs. Read
[stateful factory examples](factory-patterns.md) when state management appears
to be a separate job with useful operations of its own.
