# `satisfies` at the composition boundary

A Codex screen lets you steer a running agent. A shared composer lets you
send an assignment to whichever agent you select. Can both screens use
the same Codex object without adding `steer?` to every agent?

## Write the shared caller first

The composer needs to send an assignment and open the resulting chat.
That tells us what it passes in and what it needs back. These examples
assume a successful send to keep the contract small.

```typescript
type Assignment = { project: string; brief: string };
type Delegate = {
	delegate: (input: Assignment) => Promise<{ id: string }>;
};

function send(agent: Delegate, draft: Assignment) {
	return agent.delegate(draft);
}
```

Inside `send`, only `delegate` is available. If the button only submits a
draft, give it an `onsubmit` callback. The parent can choose the agent.
An inbox that reads and archives chats can define its own contract. Combine
the two with `InboxAgent & Delegate` only where a caller needs both.

## Check the collection where the implementations meet

Suppose the picker promises two providers. The factories take different
inputs and return different methods. The declarations stand in for the
types TypeScript would infer from the implementations.

```typescript
type Provider = 'codex' | 'claude';

declare function createCodex(options: { endpoint: string }): {
	delegate(input: Assignment): Promise<{ id: string; turnId: string }>;
	steer(turnId: string, text: string): Promise<void>;
};
declare function createClaude(): {
	delegate(input: Assignment): Promise<{ id: string }>;
};

const agents = {
	codex: createCodex({ endpoint: '/codex' }),
	claude: createClaude(),
} satisfies Record<Provider, Delegate>;

function submit(selected: Provider, draft: Assignment) {
	return send(agents[selected], draft);
}

async function startAndSteer(draft: Assignment) {
	const { turnId } = await agents.codex.delegate(draft);
	await agents.codex.steer(turnId, 'Check mobile too.');
}
```

Add a provider to `Provider` and the compiler flags the missing entry. Remove
`delegate` from either factory result and the compiler flags that entry too.
If the registry itself defines which names exist, derive them with
`keyof typeof agents`. A key union derived from the registry cannot detect
an omitted provider.

The distinction matters even if every provider happens to implement `steer`
tomorrow. `agents[selected]` would then expose it. The `agent: Delegate`
parameter still limits `send` to `delegate`.

## Decide where the check earns its place

| What the caller does | What to check |
| --- | --- |
| Uses one known implementation | Keep inference. Name its full type with `ReturnType<typeof createCodex>` if needed. |
| Selects an existing object | Check the objects together, as above. Each factory can take its own dependencies. |
| Constructs the selected implementation | Check `satisfies Record<Provider, () => Delegate>` if the caller invokes every factory without arguments. |
| Loads a provider module | Check the exported kit against the host's contract. Check the loader map for missing providers without eagerly creating their sessions. |
| Exposes the same public API for every implementation | Annotate the public value or parameter with the contract. Keep the concrete object available internally. |

A fresh object literal can trigger excess property checks. If a factory
returns extra methods, check its result as above. Adding `satisfies Delegate`
directly to `return { delegate, steer }` can flag `steer` as an unknown key.
See [editor experience](editor-experience.md) for the effect on callers.

## When the call already checks compatibility

If a typed client already exposes every provider, try the operation directly.

```typescript
function submitDirectly(selected: Provider, draft: Assignment) {
	return agents[selected].delegate(draft);
}
```

Try this as the only caller and remove `satisfies Record<Provider, Delegate>`.
The call still fails if a selected provider cannot accept the draft. But if
one provider starts returning `void`, this function still compiles. Reading
`id` from the result or declaring the expected return type would catch that
change. Keep the explicit check when you want the error at registration.
Reuse an existing typed client when it already guarantees what the caller needs.
