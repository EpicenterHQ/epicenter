---
name: specification-writing
description: Write a spec, a temporary plan the owner approves and an agent builds from. Use when asked to write a spec, plan a feature, or create a planning or design doc.
---

# Specification writing

A spec is a temporary plan for work too big to settle in one chat. It says
what we're building and why, concretely enough that the owner can approve or
correct the direction and an agent can then build it without coming back to
ask.

It lives at `specs/YYYYMMDDThhmmss-kebab-name.md` in the repo root. Commit it
while the work is underway, so the plan is on record even though the file
won't last. When the work lands, its lasting rules move to the `## Decisions`
section of the README beside the code and the spec is deleted. Git keeps the
history; [the lifecycle](../../../specs/README.md#lifecycle) has the steps.
