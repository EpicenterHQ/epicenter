# Find a simpler design

Propose a simpler design for an existing system and show exactly which code
that design makes unnecessary.

## Find why the code exists

Follow a real caller through the relevant code. Write down the helpers,
state, and coordination involved, what they do, and how they depend on one
another. Use actual names and call paths. Reuse what the investigation has
already established.

Look for groups of code that exist because of the same choice. For example,
an update queue, a live-reconfiguration helper, and coordination flags may
all exist to keep a handle alive while its settings change. Follow that
choice into the surrounding system to see what makes it necessary.

## Show a different composition

Sketch a simpler design from what the caller is trying to accomplish.
Consider changing the choice that makes a group of code necessary.

For the handle example, the proposal could be:

> Save the setting and reload the app. Startup creates the configured handle.
> We can then remove the update queue, the live-reconfiguration helper, and
> the flags that coordinate updates.

Show the current and proposed caller code together. Identify the functions,
state, and branches the proposal would remove, using their actual names and
locations. Explain why they are no longer needed. When a responsibility
moves, show where it goes.

Bring the user the simpler design alongside its concrete removals. Use
[rethink](../../rethink/SKILL.md) when the proposal changes what someone can
do or expect.
