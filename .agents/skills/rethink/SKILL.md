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

**Ask what has to survive a change.** Instead of keeping a handle alive
while its setting changes, restart it with the new setting. If a window
belongs to one folder, opening another window can eliminate all the work
of switching folders and cleaning up after each switch. If the whole page
depends on the signed-in account, reloading it may be simpler than teaching
every component to switch accounts. Check what would disappear with the
old page, especially unsaved work.

**Ask which promise you could stop making.** A one-time operation may not
need a permanent feature. If the data is plain and easy to inspect, an
agent might migrate it once. If a SQLite file holds only a cache you can
rebuild from its source, you may not need a migration at all. Say what
someone would give up if you dropped the promise.

**Look for the simplest system to own.** When you remove a responsibility
from the software, ask who picks it up and how often. A little more code
can be worth it if it means nobody has to notice a failed job and rerun it
every week.

**Imagine changing your mind.** What could you take with you? What could
you regenerate? What would you have to do all over again? You can have
another model analyze a collection of videos. You can't recover which
cuts someone rejected, or why, from the finished video.

## Rebuild beside the original

Starting over in thought doesn't require starting over in code. Sometimes
the right change is to delete three lines. When the design itself needs
replacing, build beside the original. Rethinking doesn't authorize a
rebuild; propose it first and wait for the user's go-ahead.

Don't edit the old version into the new one. Make the new one next to it,
either `writing-new` beside `writing` or `apps/whispering-old` moved aside so
the new one can take the name, and build it from empty. Keep the old one open
as evidence while you work. When the new one does what it's for, check the old
one for anything worth keeping that never came back. Then delete it and give
the new one its name. Sweep for anything still pointing at the old one. Stale
imports, exports and comments still compile, and they mislead the next reader.
Don't keep compatibility with anything that never shipped.
