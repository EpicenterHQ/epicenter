---
name: handoff
description: "Draft a prompt for the user to give another agent. Use when asked how you would ask an agent, what to send, or for a handoff, continuation prompt or paste-ready instructions. For an explicit request to contact the agent, use delegate."
argument-hint: "What should the next agent accomplish?"
metadata:
  author: epicenter
  version: '8.0'
---

# Handoff

The user is the sender. “How would you ask Fable to review this?” is
complete when the user has the wording. Return the prompt and stop.
Leave out offers, approval requests and plans to send it. Any next steps
inside the prompt are instructions for the recipient.

Use the destination the user names or keep the prompt agent-neutral.
For a wording question, work from the scenario given. Keep unknowns as
questions for the recipient. Skip the repository search unless the user
wants a handoff grounded in existing work.

Give the next session enough context to make the next useful judgment. The
recipient cannot see this conversation: preserve the intent, evidence, and
reasoning it would otherwise lose, and point to accessible sources for details
it can recover. Do not assume tools or delegation arrangements from the
recipient's name.

## Ground it first

For a handoff of existing work, look before writing. For code that usually means:

```bash
git status --short --branch
git diff --name-status
git diff -- <relevant paths>
```

Then read the files, tests, specs, ADRs, or logs the prompt will point at, and
distinguish work completed from checks actually run, their results, and what
remains unverified. For
non-coding work, gather the equivalent source material. Skip the grounding pass
only for something obviously small.

Match the prompt to the recipient's known access. Identify the checkout and
relevant paths when it can read them; otherwise include the excerpts or
evidence needed for the next judgment. When access is unknown, include the
essential context and name any missing source or tool needed to proceed.

## Write it

Lead with the mission and the artifact wanted. Explain where the work stopped,
what remains unresolved, and the next useful action or question. Give the
recipient enough of the larger objective to understand why that step matters
and what remains afterward.

Two things are easy to leave out and expensive to lose: the evolution that
explains the current direction (what the user reacted to, what was tried and
dropped), and what the user will recognize as right beyond a passing test run.

For implementation handoffs, direct the recipient to implement and verify the
accepted outcome through completion, with
[independent-review](../independent-review/SKILL.md) checkpoints suited to the
work. Preserve agreed checkpoints and choose useful ones from the task context;
where the evidence is still missing, have the recipient choose and revise their
placement as implementation develops. Place reviews where findings can change
dependent work before it is built. Review the cumulative implementation and
remaining plan, resolve findings, update the plan where those findings change
it, and continue within the accepted scope. A checkpoint ends the review, not
the assignment. Preserve explicit user limits and narrower research or
review-only deliverables.

Carry forward unresolved findings and the task-start baseline so cumulative
reviews can distinguish task changes from existing work. If implementation has
not begun, have the recipient capture that baseline before editing. If an
ongoing task lacks a baseline, state the gap rather than treating the handoff
state as evidence of what predates the task.

Name real hazards: dirty user work, destructive git, deploys, migrations,
security, licensing boundaries, dead paths to avoid, explicit non-goals. Leave
out hazards that are merely conceivable.

Let length follow the mission. Keep history when it explains the current
direction or prevents repeating a failed approach. Omit transcript bulk and
details the recipient can readily recover from the sources you identify.

## The posture that makes it work

Say what you think is true and why. Distinguish explicit user decisions from
observed behavior and your interpretation. The recipient should preserve the
user's constraints while remaining free to re-check evidence, disagree with
your conclusions, and choose its approach.

Close with the likely verification commands or evidence targets, and with what
counts as done: a review memo, a PR-ready diff, a clean implementation branch,
a verified command set, or a blocker list with the smallest remaining
decisions.

Read the prompt as someone arriving cold: can they tell what to accomplish,
what is known, and how to move forward without guessing at missing conversation?
A thorough summary that leaves the next step unclear is not a finished handoff.

A progress summary for the user is an ordinary response grounded in branch and
session state, not a handoff artifact.
