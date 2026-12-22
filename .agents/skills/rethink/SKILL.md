---
name: rethink
description: "Start over and decide what's worth keeping. Use when rethinking a design, rebuilding or rewriting something from scratch, asking for a `-new` draft, starting with a clean slate or greenfield, or applying the Marie Kondo method; when accumulated fixes and exceptions suggest the shape itself is wrong; or when simplifying, refactoring or collapsing anything."
---

# Rethink

Rethink starts over. Ask what the work is for, imagine what we'd make today
if nothing existed yet, and decide what's worth keeping from what does.

Work out the intent first, as if nothing existed, so the current version can't
suggest the answer. Say it plainly and let the user correct it until it's
right. Then find the shape: the few large pieces and how they fit, still
assuming none of today's features, behaviors, rules or names. Keep designing
from scratch as you work down into the details. The old version is evidence
you can consult, but it doesn't make design decisions. Each piece earns its
place by being worth what it costs to understand. A little repetition can cost
less than a shared piece everyone has to learn. When something keeps going
wrong, go back up. The trouble may be the shape, or the intent.

Ask what has to survive a change. Often nothing does. Don't keep a handle
alive while its setting changes; restart with the new setting. Don't build a
window that switches folders and cleans up after each switch; open a new
window. Don't update every component that depends on a setting the whole page
is built on, like the signed-in account; reload the page. Don't migrate a
SQLite file that only holds a cache; delete it and sync again. Ending one life
and starting another can delete everything that kept the old one alive. Just
make sure nothing the person cares about dies with it.

Ask which promise you could stop making. If the person can do something
themselves, the software may not have to do it for them. A full data reset is
simpler when they clear each device than when the app tracks every device to
clear it. If they have a coding agent, you may not need migration code: keep
the data plain and easy to repair, and let their agent migrate it. Say plainly
what that asks of them.

## Rebuild beside the original

Rethinking doesn't authorize rebuilding; propose first, and rebuild when the
user says to.

Don't edit the old version into the new one. Make the new one next to it,
either `writing-new` beside `writing` or `apps/whispering-old` moved aside so
the new one can take the name, and build it from empty. Keep the old one open
as evidence while you work. When the new one does what it's for, check the old
one for anything worth keeping that never came back. Then delete it and give
the new one its name. Sweep for anything still pointing at the old one. Stale
imports, exports and comments still compile, and they mislead the next reader.
Don't keep compatibility with anything that never shipped.
