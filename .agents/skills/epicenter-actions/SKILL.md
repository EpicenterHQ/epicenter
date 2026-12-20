---
name: epicenter-actions
description: Decide what becomes an Epicenter action and which steps must stay together. Use when adding, splitting, merging, describing, or reviewing an app's actions.
---

# Epicenter actions

What does the caller want to accomplish, and what must hold even if the
caller skips a step or retries after losing a response?

## Action or agent

Reading an existing file may be enough. An action earns its place when
it computes a useful answer, protects a write, or does work such as rendering.

For another way to read an existing file, consider a [file view](../../../packages/core/README.md#files).
Register callable groups under `actions` and trusted screens under `apps`
in `epicenter.ts`. A screen can use several existing groups.
Only the home's `mcp` list grants tools. Omit it for no tools.

An action fetches the secrets it needs when it runs. The person stores
them in the secrets manager.

## One job each

Split steps when a caller can use them independently and decide what to
do next. For example, an agent can listen to a narration before choosing
which scenes to render. A skill can explain how to make that choice.

Keep guarantees in code. If publishing requires approval for a specific
account and must survive a retry without posting twice, the publish action
has to enforce those conditions for every caller.

## Descriptions

An agent chooses an action by reading its description, so write it for
that reader:

- what the action does, in the caller's words;
- what it changes, and what it costs when it spends money;
- when it refuses, and what to do then.

Describe each input field the same way: what to pass and what happens
when it is left out.

See [the actions contract](../../../packages/core/README.md#actions-and-apps)
for `defineAction`, `update` and `signal`.
