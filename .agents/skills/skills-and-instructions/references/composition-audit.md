# Composition diagnostics

Investigate the reported friction: an irrelevant skill loads, two instructions
conflict, references break, or several files repeat the same judgment. Read the
involved instructions together before deciding whether to narrow, merge, move,
or delete them. Shared vocabulary and multiple skills contributing to a task
can be useful; neither requires a taxonomy or a unique owner for every phrase.

## Links and anchors

From the repository root:

```bash
bun run .agents/skills/skills-and-instructions/scripts/audit-skill-links.ts --root .agents/skills/<skill-name>
```

The scanner checks Markdown links and heading anchors, excluding fenced and
inline code. Omit `--root` for a library-wide check when the change warrants it.
Exit 1 reports findings; `--json` produces structured output. Renames also need a
search for incoming references and a check of the associated Claude symlink.

## Description overlap

For a phrase involved in an actual selection problem:

```bash
bun run .agents/skills/skills-and-instructions/scripts/audit-routing-collisions.ts --explain "trigger phrase"
```

Stdout lists `phrase -> skill/SKILL.md` matches, annotated as `[claims]` or
`[disclaims]`. Always-on instruction hits appear on stderr. Exit 0 means exactly
one lexical claimant, 1 means zero or several, and 2 means a usage error.

This is substring matching with disclaimer heuristics, not model selection.
A nonzero result asks for inspection, not automatic rewriting: legitimate
composition can produce several matches, and intent can select a skill without
any literal match. When actual selection needs investigation, try the request
in fresh sessions.

## Repeated guidance

Search the involved files for the repeated idea and read each occurrence in
context. Keep the judgment with its owner and link from a caller that needs it.
A repeated heading alone does not establish duplication, and one caller alone
does not make a useful user-facing capability redundant.

Explain what the proposed deletion changes for a real request. If the user must
now remember an extra step or the agent must reconstruct a local convention,
count that cost before calling the result simpler. Stop when the reported
problem is resolved; a standing audit loop is not part of ordinary maintenance.

## Try nearby requests

When changing the thinking and delegation skills, compare the decisions these
requests produce. Several skills can contribute. Check what the agent would
actually do, especially whether it would launch work or change files.

| Request | Expected decision |
| --- | --- |
| Something feels off about this inbox. Help me put it into words. | Use dialectic to clarify intent. |
| From scratch, would we even keep this queue? | Rethink the product promise. |
| Simplify the queue while keeping every behavior. | Use code-collapse within the existing promise. |
| Do one final sweep of what you implemented. | Review your own cumulative changes with post-implementation-review. |
| Get a second opinion on the architecture. | Use adversarial-review for independent judgment. |
| Ask Fable to challenge the design from first principles. | Combine rethink, adversarial-review and delegate. Send one brief to Fable. |
| Ask Gemini to check the SDK docs. | Delegate research. No review panel needed. |
| Write a prompt I can paste into Codex. | Prepare a handoff. Leave launching to the user. |
