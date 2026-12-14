# Coordinator protocol

[SKILL.md](../SKILL.md) describes your responsibility for developing the design
with the person.

## Staff and brief the reviewers

Carry forward the shared intent. If it is unsettled, develop it with the person
through [dialectic](../../dialectic/SKILL.md) before briefing reviewers.

Give each reviewer the request, intended use, requirements, source evidence,
and review guidance. Separate the person's decisions from your assumptions.
Include verification results and open questions. For implementation reviews,
include the task-start baseline and cumulative diff, accounting for relevant
uncommitted and untracked files and distinguishing unrelated work.

Give everyone the same challenge:

> Pursue the strongest greenfield design for this subject. Show what you would
> build and why.

Keep initial accounts private until all arrive. Where anchoring matters, let
reviewers form accounts before seeing the proposed design and its rationale.
Say when the request or visible source already reveals it.

Unless the person specifies otherwise, start two independent, read-only
reviewers without asking for confirmation:

- Claude Fable 5.2 (`claude-fable-5-2`)
- GPT-6.3 Astra (`gpt-6.3-astra`)

Use your own agents for your model family and
[delegate-codex](../../delegate-codex/SKILL.md) or
[delegate-claude](../../delegate-claude/SKILL.md) for the other. Pass the
model IDs above explicitly to override delegation defaults.

If either reviewer is unavailable, say which one and continue with the
other. If neither is available, review locally and say so. Evidence helpers
don't count as reviewers.

## Run the exchange

Keep source evidence stable during each reviewer turn. Defer implementation
that depends on an unsettled design choice.

For each follow-up, give the current proposal, what changed, relevant evidence,
and the question. Preserve who raised an objection and why. Pass the person's
decisions to affected reviewers. Add a reviewer when an unresolved question
needs one.

Investigate material disagreements, and pass meaningful revisions back to the
reviewers they affect. Do not force consensus: report what reviewers support,
any conditions, and any unresolved minority objections clearly.

## Continue after review

Explain the recommendation and remaining conditions. Carry findings into
authorized work; a review alone does not authorize implementation or changing
an explicit requirement. After implementation, use
[post-implementation-review](../../post-implementation-review/SKILL.md).
