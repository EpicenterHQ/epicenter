---
name: ui-design
description: Design an Epicenter screen by asking what the person comes to it to do, then compose it from @epicenter/ui so every app feels like one family. Use when designing or reviewing a screen or how someone moves through a task, even if the layout stays the same. Not for changing a part inside @epicenter/ui itself, or a one-line CSS fix.
metadata:
  author: epicenter
  version: '2.0'
license: Complete terms in LICENSE.txt
---

# UI design

Epicenter is many small apps built from one shared set of parts, so they
feel like one family: the same buttons, colors and places for things. Each
screen is designed around what the person comes to it to do.

So before drawing anything, say in one line what the person comes here to
do, such as "You come here to see what's coming up and act on anything
due," and let the user correct it. That line decides the screen; the parts
only carry it out. A change that leaves the screen's purpose as it was,
such as a new field, needs no line: build it.

When a screen brings someone back to older work, try the return journey
in the [art direction](../../../docs/art-direction.md). Can a writer follow
a quote to the right moment in a recording and get back to the sentence
she was editing? Check what the screen remembers when she returns.

## Show the interaction when timing matters

A familiar layout can still leave a design question open. After archiving
a message, can someone tell which message the next keystroke will act on?

Show just enough of the task to answer the question. A short video walkthrough
can show when the selection moves. If the person needs to try archiving
several messages at their own pace, give them a working preview with
sample data. Say which behavior is simulated.

## Compose it from the shared parts

The parts are `@epicenter/ui`. Its README says what each part is for and
names the few arrangements most screens use; its Decisions say how every
screen looks and behaves, buttons and tooltips included. Read them before
designing. Never copy shadcn-svelte components into an app.

When another screen already has the layout and interaction you need,
follow its example and build without a mockup. An app may put parts
together in its own components, as a task's page puts a Page, its fields
and a Bar together, but never recreates a part or its look.

## Don't hand-make what a part already does

Before writing markup or a style, ask whether a part, one of its variants,
or a theme color already does it. These usually mean one does:

- a wrapper `div` whose only job is carrying classes
- a hex, RGB or palette color where a theme color fits
- an arbitrary value such as `text-[11px]`
- the same classes copied across screens

Use the part and delete the hand-made version. When reworking an old
screen, don't carry its classes over line by line: it shows what the person
needs, not how to build it.

Before building behavior by hand, check [what the browser can already do](references/web-standards.md).

An app imports `@epicenter/ui/theme.css` and sets `--hue`, `--tint` and its
primaries in its own stylesheet. Keep the same tint in light and dark.
Page colours come from the package's formulas; do not hand-write surfaces
or introduce named themes. Changing the shared rule is the user's call.

## When the parts run out

When no screen is arranged the way this one needs, the arrangement is new.
Show the user a mockup before building it: the real parts with sample
data, at phone and desktop width, in a file of its own. In a home that is
a page under `previews/`, built the way `scripts/design-system` builds its
gallery, without editing the gallery. When it's a question other apps
have answered, such as where undo goes or how a phone
shows two panes, say how two or three of them do it, so the choice is
either familiar or deliberately different. Build once the user says it's
right. A new arrangement needs no name.

When a part seems missing, such as a date picker no app has needed before,
treat adding it as the user's decision, because every app shares the
package and it is published. First try composing what exists: most needs
are met by parts put together as they are. Don't bend a part for one
screen with an option or variant only that screen uses. If something new
is truly needed, propose it as a small block that combines with the
others: what it's for, how it would look, and what it replaces. Add it to
`@epicenter/ui` only once the user agrees, with a Decision in its README.
Meanwhile, arrange the parts that exist; don't hand-make a copy of the
missing part in the app. A part that handles focus, keyboard or screen
readers is worth proposing even when only one screen needs it, so it isn't
rebuilt wrong elsewhere.

## Look at what you made

Open the running screen at phone and desktop width and use what changed
as a person would. Check any view the change could break. For a repeated
action, do it twice without resetting the screen. Where did focus go?
If a save can fail, check what the person still has to work with after
it fails and whether they can retry without retyping.

If a preview settled a design question, repeat that task in the running
app and check the outcome the user chose. For example, archive twice
with the keyboard and check which messages actually moved.

Fix what looks wrong and look again. Say briefly what you checked and
what you couldn’t. [Verification](references/verification.md) covers how.
