---
name: pull-request
description: Write Epicenter pull request titles and bodies. Use when creating a PR or editing its text, not for local commits, branches or issue replies.
---

# Pull requests

A pull request body explains why the change is the way it is. Keep it short, and make it read well: a few paragraphs of reasoning with code woven in where code says it faster. Pseudocode is fine. Each block should help the reader see why, not repeat the diff.

The title is the changelog entry, so write it for someone reading release notes, in conventional commit form: `fix:` for a fix, `feat:` for something new, and `!` when it breaks callers, as in `feat!:`.
