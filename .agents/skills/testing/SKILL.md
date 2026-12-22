---
name: testing
description: Remove tests that protect nothing and rethink a suite from scratch. Use when writing, reviewing, deleting or reorganizing tests.
---

# Testing

A bad test is worse than no test. A test is there to fail when something you
care about breaks. One that can't do that still looks like coverage and still
needs upkeep, so deleting it makes the suite better.

For each test, ask what would have to break for it to fail, and whether its
setup lets that happen. If you can't tell, break the code on purpose and see
whether the test fails. A test that compares values it built itself can't
fail. Neither can one whose fake skips the part under test. Delete those, or
rewrite them when the behavior matters. When a test does catch something
real, name what still catches it before you delete; if you can't, keep the
test. A failing test is a finding. Work out whether the code or the
expectation is wrong before you change either.

Read a test together with its neighbors. Ask how you'd test this behavior if
none of them existed, the way [rethink](../rethink/SKILL.md) starts over, and
whether that suite would be smaller. A few scenarios through the real path
often replace many checks of single pieces. Ask the same before adding a
test. An export or helper that production code has only so a test can reach
it goes with the test.
