---
name: independent-review
description: "Obtain an independent judgment on a proposal, design or implementation. Use when asked for a second opinion, independent assessment, adversarial review, or to have someone challenge, critique or evaluate an approach. For how to ask a reviewer or what to send, use handoff."
---

# Independent review

First decide who will ask the reviewer. “How would you ask Fable to
review this?” requests wording only. In that case switch to
[handoff](../handoff/SKILL.md) now and return the draft to the user.
Skip the coordinator protocol and all plans to send the brief.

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

Use the independent findings to revise and test the design as a whole.
If they call the goal into question, revisit it with the person.

Continue the review only while another round could materially change the
decision. Before asking again, name the open question and how the answer
would affect the recommendation. Stop when only a request for agreement
remains. If an important disagreement needs the person's judgment, explain
what you tried and which tradeoff they need to decide.

## Explain what the review supports

Recommend what to do, including keeping the current design if warranted.
Explain which findings changed your judgment, the costs, unresolved
objections and what remains unverified.

Call a proposal agreed only if every reviewer explicitly supported that
version. Report conditions and unresolved objections. A review can end
with disagreement. An unresolved correctness or safety blocker still
prevents accepting the design.
