---
name: tauri
description: "Keep Rust and the page in agreement in Whispering's Tauri code: generated Specta bindings, Rust errors that reach TypeScript, and checking a change in the running desktop app. Use when changing a Tauri command, a Rust type or error the page receives, `invoke`, `bindings.gen.ts`, or a capability."
---

# Tauri

## Generated bindings

The page calls Rust only through `commands` in a `bindings.gen.ts`, and every
type Rust shares arrives in the same file. Never edit one, call `invoke` by
name, or write a TypeScript type or schema for something Rust defines.

## Errors that cross to TypeScript

Every builder sets `ErrorHandlingMode::DataError`, so a fallible command
returns `{ data, error }`. That is already Wellcrafted's `Result`; don't wrap
or reshape it. The error type is never nullable, because a `null` error means
success.

An error enum is tagged `#[serde(tag = "name")]`, the shape of a Wellcrafted
tagged error, so `error-handling` applies from there. Nothing checks that type
at runtime: a command the capability doesn't grant rejects with a plain
string, and the generated helper hands it over as the enum.

## Check it in the running app

Compiling and fresh bindings show that the two sides agree, not that the change
works. Run `bun dev:whispering:desktop` and exercise it there;
[ui-design's verification reference](../ui-design/references/verification.md#the-desktop-app)
says what counts.
