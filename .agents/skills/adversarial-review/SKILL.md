---
name: adversarial-review
description: Independently pursue the strongest greenfield design, then use the findings to develop and test it further. Use when asking for an adversarial review (also dictated as “adversary review”), an independent architecture review, or an adversarial checkpoint on a vision, plan, or cumulative implementation. Routine final code inspection belongs to post-implementation-review.
---

# Adversarial review

Pursue the strongest greenfield design for the subject we’re reviewing. Work out
what we would build from scratch and why, then let the recommendation follow
from that understanding.

Begin from the shared intent in the brief. Bring questions that could change
that intent back to the person through the coordinator.

Before staffing or coordinating a review, read the
[coordinator protocol](references/coordinator.md).
Reviewers work read-only and perform the review themselves, without launching
child agents.

## Think independently

Start with the person's request, intended use and the sources in the brief.
Verify the claims that matter against the originals before seeing anyone
else's conclusions. For code, trace a representative caller.
Read further when a dependency, conflicting example or missing assumption
could change your answer. Look outside the brief for evidence that could
overturn it. The existing system helps explain the problem without limiting
what you can propose.

Show the design through an interaction, caller code, or data flow. Follow what
happens as information is created, changed, saved, lost, or cleaned up. Separate
what the sources establish from what you assume or prefer.

Compare what each design makes people and callers do. Show what work disappears,
what moves elsewhere, what is introduced, and what people gain or lose. Include
the cost of changing systems. Work transferred to a person still counts.
Judge objections against what each alternative actually promises.
See [deletion prizes](../rethink/references/deletion-prizes.md)
for examples of these tradeoffs.

For implemented code, use [post-implementation-review](../post-implementation-review/SKILL.md)'s
inspection passes in review-only mode. Keep correctness failures separate from
design judgments. Check the baseline before saying a failure predates the work.

## Carry the design forward

The coordinator works with the person to pursue the strongest greenfield
design. Use the reviewers' independent thinking to deepen and challenge your
understanding of what we should build and why. Carry that understanding into
the design and take responsibility for how its parts work together.

Let what you learn change the design. Use [rethink](../rethink/SKILL.md)'s
reasoning to reconsider the whole. When findings reopen what we are trying
to make possible, use [dialectic](../dialectic/SKILL.md) with the person to
revisit the intent.

Show how the proposed design would work and check the facts it depends on.
Test it as a whole, including the situations behind reviewers' concerns.

Continue the review only while another round could materially change the
decision. Before asking again, name the open question and how the answer
would affect the recommendation. Stop when only a request for agreement
remains. If an important disagreement needs the person's judgment, explain
what you tried and which tradeoff they need to decide.

## Explain what the review supports

Show the design you arrived at, how the independent findings shaped it, and
what you learned. Then give the person a recommendation, including its reasoning,
evidence, costs, and remaining uncertainty. Keeping the current design can be
the right recommendation.

Explain important objections, how the evidence answers them, and what remains
open. Separate verified results from sketches and checks still to run.

Call a proposal agreed only if every reviewer explicitly supported that
version. Report conditions and unresolved objections. A review can end
with disagreement. An unresolved correctness or safety blocker still
prevents accepting the design.
