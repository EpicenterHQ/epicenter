# @epicenter/ui

The buttons, text boxes, tick boxes and other small parts every app's screen
is built from, kept once. They are Epicenter's own: the look is ours, in
`controls.css`, and the keyboard and screen-reader behaviour of menus,
tooltips and choices comes from [bits-ui](https://bits-ui.com). Some began
as shadcn-svelte's and keep its file layout, but nothing here is kept in step
with it.

| Path | What it is |
| --- | --- |
| `theme.css` and `product.css` | Import one. Both load `base.css`, `palette.css` and their own values from `appearances/`. |
| `base.css` | Tailwind, fonts, shared colours, focus rules and `controls.css` |
| `palette.css` | Seven page colours calculated from the app's `--hue` and `--tint` in light and dark |
| `controls.css` | Shared rules for how a button, a text box and a tick box look and move in every state, the window an app fills (`app-window`), the mark beside an app's name, the group heading (`group-label`) and a toast's action button |
| `Nav` | A short row of equal-width destination links. Supply a navigation `label` and `links` with unique labels, hrefs and a `current` boolean derived from the route. |
| `Button`, `IconButton`, `SegmentedControl` | Things you press. `Button` holds words and has five variants. Use `raised` for a tactile action in the default theme and `primary`, for the main action of what you're looking at; `default`, left out, is a faint tint (`flat flat-tint`); `plain` is bare (`flat`); `danger` is a pale red pill (`flat flat-danger`). `pending` marks it busy, greys it and ignores presses while keeping focus, and shows a spinner in place of its icon (an `IconButton`'s whole content); its words stay the caller's ("Adding…"). `IconButton` holds one icon, bare or `primary`, and names it in a tooltip. A flat button is filled with the app's colour, thinned, while it is on. A two-way switch, `<SegmentedControl label="Show as" options={…} bind:value />`, uses a shared background with a distinct selected segment in Unified; one side is always chosen |
| `Input`, `Textarea`, `Select` | Things you fill. `field` is hollow while empty and level once it holds something. `Select` is one tag: `<Select label="Model" options={…} bind:value />`, its pill showing the chosen option's label |
| `index.ts` | The whole of what an app may use, imported as `import { Button, Field, Input } from '@epicenter/ui'`. Each part is one file named for it, such as `Button.svelte`; nothing here is imported by path |
| `Checkbox`, `RadioGroup`, `Switch` | Things you turn on. `tick` is a hollow with a rim that fills with `--primary`. `<RadioGroup label="Project" options={…} bind:value />` draws each option as the radio and its words, with an optional `description` under them; `row` sets them side by side. `<Checkbox label="…" description="…" bind:checked />` is the box and its words drawn the same way; without `label` it is the bare box a row's `start` holds |
| `ListHeader` | Tools above a List. Put a checkbox in the optional `start` snippet and search or actions in the body. Use it alone or as the contents of `Head`’s `under` snippet. |
| `List`, `Row`, `ListLabel` | Things to pick from. `<List label="Notes" variant="default \| grouped \| menu \| table" bind:cursor bind:ticked more={…}>` holds `Row`s and `ListLabel` headings. `variant="grouped"` puts a surface behind each section with a shared action column. `variant="menu"` is a compact secondary list with normal list semantics and lower keyboard priority than the main list (36px in Unified, 32px in Product); `variant="table"` is the 1-line columnar triage list with hairlines. A `Row` has five places: `start`, title (children), `corner`, `detail`, and `end` (handed `{ tabindex }`). `current`, cursor, ticked, unread and `done` are built in. `ticking.ts` is the rule for x, shift-click and Escape |
| `Thread`, `Message`, `Gist` | Conversations read in chronological order (oldest at top, long prose opens at its start): `<Thread label="Messages" older={…} top={…}>` holds `<Message variant="received \| sent \| prose" who when images status above below>`. `Gist` is the summary line at the top of a thread |
| `Feed`, `Post` | Top-down feeds separated by hairlines: `<Feed label="Timeline" more={…} bind:cursor>` holds `<Post value who sub when avatar href images above below>`, sharing the roving keyboard cursor (`cursor.svelte.ts`) with `List` |
| `Page` | One thing, opened: `<Page title meta back backLabel facts={[['Budget', '$500']]}>` with a `lede` snippet and the body as children |
| `Head` | The strip across the top of a pane: `<Head back backLabel title meta about>` with `start`, `end` and `under` snippets. Back in words (`backLabel`, defaulting to `"Back"`) or the menu button, a title with its line under it, buttons at the end, then an optional full-width row such as a search box. A pane has a Head or a Page title, never both |
| `Bar`, `Reply` | What you do next, under a `Thread` or a `Page`. `<Bar>` holds Buttons, the main one first and the rest in its `end` snippet, or a `<Reply bind:value chips sending onsend label>` with a `tools` snippet |
| `Panes` | Layout only: `<Panes open={id !== undefined} class="[--panes-side:13.5rem]">` with a `side` snippet for the list and the open thing as children. Side by side when the panes are wide (`>= 48rem`), one at a time when narrow |
| `Resizer` | A pane's edge you drag: `<Resizer label="Preview width" edge="start" bind:size min max remember="name" />` inside the pane it resizes, which must be positioned and must not scroll itself. `size` is pixels, or undefined for the pane's own default. Arrows move the edge, Home and End go to the limits, Enter or a double click returns to the default, and `remember` keeps the width on this device |
| `Sidebar`, `SidebarButton` | The level above a screen: `<Sidebar label="Views and accounts">` with a `nav` snippet for what it holds (`variant="menu"` `List`s), an optional `foot` pinned under it, and whatever is beside it as children: a `Panes`, or an app's own layout. A column when the Sidebar is 64rem wide, `--sidebar-width` across (13.5rem); narrower, a modal sheet that `<SidebarButton />`, put in a `Head`'s `start`, slides over the window |
| `route` | Where a screen is, from the address's hash: `route.hash` (raw reactive hash), `route.params` (`URLSearchParams` after `?`), `route.segments` (decoded path segments, excluding `?query`), `route.path`, `route.under('t')` for the id in `#/t/<id>`, `route.href(...segments)` for a link (`route.href('t', id)`, `route.href('ideas', name, 'edit')`), `route.go(href)` and `route.replace(href)` (typed as `HashHref` and normalized so a missing `#` can never overwrite `location.pathname`). A press on a `#/` link changes the screen inside the press, so an iPhone raises the keyboard for a box that takes focus as it appears |
| `Command`, `useCommands`, `Shortcut` | Give a button and a keyboard shortcut the same action and availability. `<Shortcut keys="mod+k" />` displays a key without binding it. |
| `Palette` | Search destinations and available screen commands together. A leading `>` shows commands only. |
| `createPicker` | Keep keyboard selection on a result while focus stays in the search field. |
| `keyboard.ts`, `keyboard.svelte.ts` | Centralized Vim-inspired keyboard layer stack (active overlay scope, then `transient` > typing > `view` > `screen` > `collection`) with one flat key-string syntax (`'e'`, `'g n'`, `'⌘K'`, `'Esc'`) and built-in Vim scrolling (`d`, `u`, `g g`, `Shift+G`). `Dialog`, `Popover`, `Select` and mobile `Sidebar` activate overlay scopes; `Button`/`IconButton`/`Input` wire their `shortcut` prop directly; `Head`/`Page` wire `back` to `Esc`; `Reply` owns available chip digits (optionally after `r`) and `i`; `List` owns `x`/`Esc` ticking; `Feed` owns `j`/`k`/`Enter`; `offerUndo` owns `z`; `useKeyboard` registers headless screen shortcuts |
| `Avatar`, `Tag` | Small pieces. `<Avatar name={…} src={…} />` is a disc with a picture or a letter. `Tag` is a small filled label, and the pill in a row's corner |
| `ExpandableSection` | A heading that opens a framed section. Give it `title`, optional `detail` (each text or an inline snippet), a separate `end` snippet for an action and the body as children. `bind:open` is optional and defaults to false. |
| `State`, `Spinner`, `Disclosure` | Screen parts. `State` is loading, empty, warning or failed, as a line or a whole pane; `Disclosure` is a section that opens |
| `type-title`, `type-heading`, `type-body`, `type-meta` | The four kinds of text, in `controls.css`, with `group-label` as a fifth |
| `Toaster`, `undo.ts` | The toasts: `Toaster`, which an app mounts once, and `offerUndo`, the message a deletion shows with its Undo |
| `ConfirmDialog`, `confirm` | Asking first, only where there is no Undo, such as files deleted from disk: `ConfirmDialog`, which an app mounts once, and `await confirm({ title, description, confirm: 'Delete' })`, true once the focused confirm button is pressed |
| `Popover` | A panel beside the button that opens it: `<Popover label="…" panelClass="…">{#snippet trigger()}Details{/snippet}…</Popover>`. The button is a plain `Button` unless `variant` names another; `button` opens it from your own element instead, such as an `IconButton` or a `Row`. The panel is 24rem wide and scrolls inside the room the screen leaves; holding only a `List`, it is a menu that hugs its rows |
| `Dialog` | A modal panel centered near the top of the window: `<Dialog bind:open label="Switch chat" {top}>…</Dialog>`. Native `<dialog>` traps focus and closes on Escape (without leaking Escape to the screen behind) or a backdrop click; `top` stays pinned above the scrolling body, and any `[autofocus]` field takes focus on open |
| `Field`, `field-context.ts` | A label over a control: `<Field label="Name" hint="…" error={errors.name}><Input name="name" /></Field>`. The `Input`, `Textarea` or `RadioGroup` inside, at any depth, takes its id, `aria-invalid` and `aria-describedby` from the field, so a call site writes no ids. A group of fields is a `div` with a gap |
| `utils.ts` | `cn`, which joins class names so a call site's class replaces a part's own for the same property |

## Using it from an app

```sh
bun add @epicenter/ui svelte svelte-sonner mode-watcher tailwindcss
bun add -d @tailwindcss/vite
```

Tailwind builds through its bundler plugin: in `vite.config.ts`, use
`plugins: [tailwindcss(), svelte()]`, with `tailwindcss` imported from
`@tailwindcss/vite`. Without it the build stops at the theme's `@source`.
The package works with Vite's default dependency optimization and the app's
standard TypeScript configuration.

A screen imports every part from one place:

```svelte
<script lang="ts">
	import { Field, Input, Select, State } from '@epicenter/ui';
</script>

<Select label="Model" options={models} bind:value={model} />
<Field label="From" error={errors.from}><Input name="from" /></Field>
```

The app's stylesheet starts with a theme and its own markup:

```css
@import "@epicenter/ui/theme.css";
@source ".";
:root {
  --hue: 56;
  --tint: 0.12;
  --primary: oklch(0.55 0.2 250);
  --primary-foreground: white;
}
.dark {
  --primary: oklch(0.8 0.1 250);
  --primary-foreground: oklch(0.22 0.025 250);
}
```

The theme brings Tailwind, the fonts and the control look, and tells
Tailwind to read the package's own files, so the parts' classes are always
built. `@source "."` adds the app's. Each Home app supplies
its hue, tint and primaries. For a compact tool like Whispering, replace
the first line with `@import "@epicenter/ui/product.css";`. All appearances
accept an app's own palette.

| Export | What it is |
| --- | --- |
| `@epicenter/ui` | Every part and helper, from `dist/index.js` with `dist/index.d.ts` |
| `@epicenter/ui/theme.css` | Unified, the default appearance |
| `@epicenter/ui/app.css` | Unified with the app supplying all palette colours |
| `@epicenter/ui/product.css` | Default styling with compact spacing, type and corners |

The default `theme.css` uses Unified. Primary and secondary controls share 12px corners.
Use `raised` for a tactile action such as Send. Compact density uses the same action styles.
`app.css` omits the palette. Use `product.css` for compact spacing and typography. The app supplies its own palette overrides.
The old `quiet.css` overlay is removed. Replace both old imports with
`product.css` and remove any `--input: var(--hollow-edge)` override.
Use Nav for linked destinations and SegmentedControl for one local choice.
When upgrading from 0.7.0, change imports and component tags from
`SegmentedNav` to `Nav` and `ToggleGroup` to `SegmentedControl`. Props,
selection behavior and keyboard shortcuts stay the same.
Use tabs with associated panels when each tab reveals a separate section.

Nothing else is exported, so no app depends on a file's place inside the
package. Svelte, Tailwind, `svelte-sonner` and `mode-watcher` are peers:
the app owns the one copy that the parts and the app share (one toast
queue, one light-or-dark setting).

Below the theme the app sets `--hue` (0 to 360) and `--tint` (0 to 1),
and `--primary` and `--primary-foreground` in light and dark. It may set a
second accent (`--second`, the ink unless supplied). Page colours come
from the shared formulas. A screen says what a thing is, a `Row`, a
`State`, a `type-title`, and adds layout only: width, margins, gaps,
position. It never picks a size, colour, weight or corner.

Most screens arrange the content blocks (`List`, `Thread`, `Feed`, `Page`, `Bar`) in one of
three common ways. **Records**, for things you look after: a `List`, a `Page`
for the one chosen, and a `Bar` of actions. **Conversations**, for things you
answer: a `List`, a `Thread`, and a `Bar` to reply from. **Feed**, for things you
read: a `Feed`. `Panes` arranges them on a wide screen and a phone (either as a
Split View pairing `List | Open Item`, or as a Focus Room pairing `Views | Wide
Inbox` that unmounts into a centered room on open). They are
common, not required: a screen that does something else, such as a home
screen with one big button over a short list, arranges the same parts its
own way.

A component nobody has yet is written here by hand: bits-ui's part for its
behaviour, or plain HTML where there is none, and its look from
`controls.css`. shadcn-svelte's version may be read for reference.

## Releases

What changed in each version, and what an app must change to take it, is in
[CHANGELOG.md](CHANGELOG.md).

The rules are [`@epicenter/core`'s](../core/README.md#releases): before 1.0,
a change that makes an app change something raises the middle number
(a removed or renamed part or prop, a changed class or colour name), and
anything else the last. Release the packed file a home has already run.

From the repository root, install dependencies with `bun install`. Then pack:

```sh
bun run --cwd packages/ui release
```

The command prints the verified archive’s temporary path and SHA-256.
Bun runs `prepack`, which calls `bun run build` (`svelte-package -i src -o dist`).
It strips TypeScript from modules and component scripts, emits `.js` and
`.d.ts` files, and copies the components and CSS to `dist/`. The archive includes `dist/` without tests, the manifest, license, README
and changelog. Do not use `--ignore-scripts` when packing.
The theme imports and `@source "."` keep their relative layout in `dist/`,
so Tailwind scans the shipped components for the parts' classes.

A workspace consumer uses the same `dist/` exports as an installed package:
run `bun run --cwd packages/ui build` before starting its dev server or build,
and rebuild after changing the parts (or run the build with `--watch`).
Whispering imports `@epicenter/ui/product.css`
for compact controls and navy surfaces. It uses `Palette` for commands,
`List` for navigation and recordings, and keeps the microphone, waveform
and floating pill in [Whispering](../../apps/whispering/README.md).

Pin the resulting tarball in the owner's home and try the affected UIs.
Run `bun run --cwd packages/ui release --check /path/to/home` to compare
the pin with a fresh build. Only `--publish /path/to/home` uploads the
package under the [release rules](../core/README.md#releases).

## Decisions

- **Pages are open by default.** Use `.ui-card` with layout padding for
  independent groups. Light pages and cards share white. Dark cards sit
  one shade above the page. Hue and tint still color the grays.
  Fields keep an even 1px border when empty, filled or focused. Light fields
  show the surface underneath. Dark fields add a faint white tint. Focus
  adds a separate 2px ring so the text stays in place.
  Reply keeps a muted fill on either surface.

- **Selection and focus are independent.** A soft fill and semibold title
  mark the current row. A two-pixel ring follows keyboard focus, including
  a row action. The app can override `--ring` independently of `--primary`.

- **Reserve lift for explicit actions.** In the default theme `raised`
  uses a pill with 4px of travel at rest and 6px on hover. The face
  sits flush while pressed or disabled. Ordinary primary actions stay flat.

- **Keep section names aligned.** ExpandableSection places the arrow
  after the title and before any independent action. Leave the frame
  around batch actions. Use `framed={false}` for history in the page
  column. A leading arrow pushed the heading away from the row titles.
  Disclosure keeps a leading arrow beside inline explanations, where
  another menu often occupies the trailing edge.
- **Use one Field for one control.** With `layout="inline"` the caption
  and hint stay together and a wide control can wrap onto the next line.
  A fixed two-column split clipped short selected values on phones.
  Field owns the control id and visible name. Additional description
  and label references follow its own. Pass `level` to nested ExpandableSection
  headings to keep the document outline intact. A standalone Select still needs a name.
  Example: `<Field label="Schedule" layout="inline"><Select options={times} bind:value /></Field>`.

- **Only a resizable pair of panes gets a splitter.** Pass `resize` with a
  separator label, `minSide`, `minMain` and a `defaultWidth(available)` in
  pixels. The app can restore `initialWidth` and save changes in `onChange`.
  Shrinking the window clamps the visible width without saving it. Arrow
  keys and dragging adjust it, Home and End reach the limits, and Enter
  or double-click resets it. The splitter disappears with the second pane.
  Fixed lists keep their CSS width and need no measurement.

- **Reply keeps progress in the primary button.** A `pendingLabel` names
  the work and blocks submission without dropping focus. A caller with
  only explicit actions, such as playing or transcribing a retained clip,
  passes `sendLabel={null}` so Enter in the editor cannot trigger one of
  them. A disabled Send beside those actions would invite a second send.

- A list reserves a trailing icon column when a row or heading actually
  shows an action. An empty snippet alone takes no space. A missing action
  between populated ones reserves the same width as the button and hit area.
- Use `list.toggleTick(value, shift)` when a whole row selects. The checkbox,
  row and keyboard share one range anchor. Clearing selection resets it.
- `onListReturn` restores the previous row, a surviving neighbor or the app’s
  fallback after detail closes. `keepRowPosition` preserves a focused row’s
  offset across refreshes. Both yield to focus claimed elsewhere. The app
  decides which row matters and when a new search starts at the top.

- All appearances align toolbar padding with buttons and bar spacing with rows.
  Row and header columns reserve the icon or checkbox plus its full click area.
  Keep those dimensions together in `controls.css` so changing an icon cannot
  put its click area across a row boundary.

- **A control’s hit area stays inside its row.** At a 16px root a checkbox
  needs 36px and a trailing action needs 40px. The larger minimum wins
  when both are present. The columns reserve that space even when wrapped
  text pins them to the first line. Otherwise a click just above the
  divider can select or copy the next item.

- A palette result carries either a destination or a command. The type excludes mixed results so rendering and selection agree on what Enter will do.
- **ListHeader shares the row’s leading and content columns.** Its
  checkbox gets the same hit area as the row checkbox. An empty start
  leaves the content at the row inset. For a full-width filter or form,
  let Head or the list’s parent supply the toolbar padding instead.
  The header sits outside the list so its tools keep their own keyboard focus.
  The app decides what Select all means, including rows still to load.
  Inferring a selection column from a checkbox inside Head tied alignment
  to a particular control and made previews repeat the spacing arithmetic.
- **Appearances set the dimensions that vary.** Shared gaps live in
  controls.css. Label insets follow the space left by one line inside
  the control. Options follow field padding and the select arrow sits
  a quarter rem closer to the edge. Independent settings for those
  relationships let the same controls drift apart.

- **Choice labels and standard rows follow control height.** The vertical
  inset leaves room for one line and a tick in both appearances. A textarea
  starts at two lines plus those insets. Fixed 40px minima and 8px insets
  made Product choices taller than their neighbouring fields.

- **Escape follows the screen, even when Panes hides Back.** The mounted
  Back action runs below selections, editors and overlays. A hidden button
  shortcut alone made desktop navigation depend on window width.
- **First and last move the cursor in collections.** `g g` and `Shift+G`
  visit enabled items so Enter opens what just came into view. A background
  list leaves document scrolling alone. Read `defaultKeyboard.shortcuts()`
  before opening help. Each layer describes its own available actions so
  an inactive overlay or disabled command cannot advertise a lower binding.
- **Reply uses only the numbers of present suggestions.** Pass
  `digitPrefix="r "` where a screen already uses digits for navigation.
  Empty suggestions never capture a prefix.


- **A two-key sequence remembers eligible registrations and command IDs.**
  Resolve live availability on the second key. A new binding cannot take
  over halfway through. Without a prefix subscriber, clear an invisible
  prefix after 1.2 seconds. A mounted KeyboardGuide keeps it visible until
  cancellation. Escape, pointer, blur, navigation, overlay changes and Tab
  still cancel it.
- **Removal away from the list preserves a gap.** While a toolbar has
  focus, leave it there. On the next j or k follow the last known order
  to the nearest surviving enabled row in that direction.
- **List and Feed movement yields to screen commands.** The collection
  containing focus gets j and k. Without that focus the first visible content
  collection gets them. Navigation lists wait for focus so a sidebar mounted
  later cannot steal the inbox's keys. Screen-specific movement wins regardless
  of which component mounted first.


- **Buttons own pending feedback.** List, Feed and Thread pass the loading
  state of their paging action to Button. A keyboard user can keep focus on
  a busy button without submitting twice. Disabling it and adding a spinner
  by hand dropped focus. IconButton reads the same command state as Button
  for its tooltip, shortcut and pending icon.
- **A collection decides where Tab lands.** Each mounted Row or linked Post
  supplies its value to the collection's cursor. A mounted cursor takes
  precedence over a current row. Keep list selection and feed scrolling
  with their respective owners. Separate Tab rules in Row and Post made it
  easy to fix focus recovery in only one.
- **Field supplies the control's accessible attributes together.** Input,
  Textarea, Select, Switch and RadioGroup inherit the id, hint and validation error. A
  group also uses the label's id. Previously the group got its name but
  missed the hint and error.

- **Press the contents and keep the target still.** A flat button, disclosure,
  section heading, row, toggle option or Select trigger gives up the same
  space below its text and icons that it adds above. Set `--press-space`
  inside the control for taller layouts. Direct vertical padding used to
  override the press on rows and headings. Only the control being pressed
  moves, so opening a section or a menu never leaves its trigger depressed.
  Compact density retains the same press behavior.

- **ExpandableSection mounts its body only while open.** A closed table
  must release its keyboard shortcuts. Keep selections and drafts in the
  caller if they must survive closing. The title is a button with its own
  keyboard focus ring. The action beside it works without toggling the
  section. If a focused control disappears, focus returns to the title
  unless it has moved elsewhere. A List would retain a cursor on the
  heading after a click. Tab moves between headings, arrows within a
  table. Use native Disclosure for inline details that should stay mounted.
  Static headings remain Head or ListLabel.

- **Dialog fits the visible window.** An on-screen keyboard can shrink or
  shift the visual viewport while the page keeps its height. At normal zoom
  Dialog follows that viewport and keeps the search field above the scrolling
  body. The browser owns pinch zoom. The commands toggle accepts repeated
  taps without triggering double-tap zoom.
  Only animate the opening on devices with hover. In iPhone Safari, an
  opening transition could send later swipes to the page behind the
  results. Palette uses the available space and keeps the selected result
  in view when the body shrinks. Apps supply content without sizing the overlay.

- **The screen chooses what its palette can do.** Pass the same live actions
  used by buttons and `useCommands` to `<Palette bind:open label="Search"
  group="Chats" {destinations} {commands} scope={route.hash} {onselect} />`.
  A destination provides `id`, `title`, `href`, `searchText` and optionally
  `when`. Modified clicks retain link behavior. The first three matches come
  before the commands. Up to 37 more follow. Keep arrow handling, dismissal
  and controls within a particular row local to their components.

- **A prompt asks for one missing value inside Palette.** Include a `Prompt`
  in the ordered `commands` array. Each has a unique command ID, label, placeholder,
  empty message and `choices(query)`. Each choice has a stable ID, label,
  optional detail and a function to run. Opening a prompt from `>` is safe.
  With an empty query, choose a row explicitly. Typing selects a matching
  choice for Enter. Back or Escape restores the previous search. If the prompt disappears,
  return to search and clear the cursor so continued typing stays inside
  the dialog. A scope change closes it. Keep field validation and
  the meaning of each value with the app.
  Refused a stack of dialogs that would take focus from the search box.

- **Search must preserve the intended target.** Give the palette a scope
  identifying the active view and record. Changing it closes the palette.
  Give commands unique IDs within that scope, including the target if it can
  change independently, such as the task being stopped. The picker looks up
  a chosen ID again on activation. Missing, disabled and pending actions drop
  out. A query can preselect a matching record. In `>` mode it can
  preselect a command link, a prompt or an action marked `preselect: true`. Other commands require an explicit choice by keyboard or click.
  Hover cannot select a command for Enter. The palette owns Escape so a
  single press dismisses it even when the browser would clear the search
  text first. The dialog's keyboard scope keeps that press off the page.

- **A prefix belongs to the registration that started it.** Dismissing or
  opening an overlay, removing the owner or pressing Tab cancels a pending
  sequence. Tab still moves focus. Reserve `g` for sequences, including
  `g g` to scroll to the top and the app's own `g i` to return home.
  A queued native close event can only dismiss a dialog that is still closed.

- **A command has one target.** Give it an `id`, a `label`, an optional
  `shortcut` and either `href` or `run`. For example,
  `{ id: 'new', label: 'New note', shortcut: 'n', href: '#/new' } satisfies Command`.
  A link goes to a hash in this app or a path like `/apps/notes/#/n/123`.
  Button, IconButton and palette rows keep native link behavior, including
  opening another tab. Modified clicks leave dialogs and sidebars open.
  A second callback could send the keyboard somewhere
  else. Use `run` for work such as replacing history or focusing a field.
  Opt in to `preselect` only when Enter on the first match in command search
  is safe. A link's address is part of the selection so a refresh cannot
  redirect Enter.

- **The screen binds a command once.** Pass the current commands to
  `useCommands` and the same objects to `<Button command={archive} />`,
  IconButton and the palette. Omit commands that do not apply. A disabled
  command reserves its key. Only an action can be pending. A link can lead
  to work in progress while remaining usable. Help and search omit blocked
  commands. IDs and equivalent shortcuts must be unique within a set.
  For a key local to one visible control, `shortcut` suffices. Buttons show
  hints inline above the compact breakpoint, icons in their tooltips.
  `Shortcut` and `formatShortcut` use the same parser as key dispatch.

- **The caller finds results. The picker tracks selection by ID.** Pass
  `createPicker({ results: query => discover(links, query), onselect })`.
  Each result needs a stable, unique `id`. To migrate from `items` and
  `limit`, filter and limit the list inside `results(query)`. This keeps
  search rules such as grouping and ranking in the screen that knows them.
  Bind the input to `picker.query`, forward `picker.onkeydown` and bind
  the list of `picker.shown` to `picker.cursor`. Setting the query selects
  the first result unless `preselect(first, query)` returns false. If the
  selected ID disappears, Enter waits for a new selection.

- **Bind lasting state and ask the part to perform a one-time operation.**
  A native control can expose its element through `bind:ref`. Use
  `bind:this` on a composite part to call its methods. An app chooses
  where focus should go without depending on the part's internal HTML.
  `List.focusRow(value)` returns whether focus landed, including when the
  cursor already named that row. A hidden or missing row returns false.
  `Reply.focusEditor()` and `Reply.focusPrimary()` restore focus when a
  tool disappears. The primary button ignores held Enter so changing
  its job from Record to Stop cannot immediately press Stop.

- **Thread owns the reader's place.** Automatic scrolling stops at the
  start of the newest prose message so the reader can start reading while
  it grows. Following the last line would push the opening offscreen.
  Bubbles and pending requests still follow the bottom. An explicit
  `followLatest()` follows the end of the current message. `thread.reveal(element)` scrolls
  only that thread. Pass `{ fromTop: true }` to include the introduction
  or `{ ifLast: true }` to follow the end when another item comes after
  the target. `thread.followLatest()` resumes following. The private
  reading-position helper observes the content and viewport for the
  lifetime of the thread, and keeps an existing item in place when
  older history arrives. Callers never have to synthesize scroll events.
  These measurements drive only the browser's scroll position, so they
  stay local to the helper without reactive state.

- **0.7.0 splits `Stream`/`Entry` into `Thread`/`Message` + `Feed`/`Post`, and
  replaces look/overlapping props on `List`, `Row`, and `Message` with mutually
  exclusive variants** (2026-12-11). Auditing all 15 Epicenter apps showed three
  places where two booleans/modes allowed impossible combinations:
  1. `Stream` (`bubbles` vs `posts`) shared almost no props or scroll behavior
     (10 conversation callers vs 1 feed caller), and `Entry`'s `mine` + `wide`
     allowed the broken `<Entry mine wide>` state. Splitting into `Thread` +
     `Message` (`variant?: 'received' | 'sent' | 'prose'`) and `Feed` + `Post`
     eliminates every cross-mode dead prop and domain word (`agent`) while
     sharing one internal roving-cursor helper (`cursor.svelte.ts`) between
     `List` and `Feed`.
  2. `List`'s `compact` + `detail="beside"` allowed the impossible
     `compact` + `detail="beside"` combo, and `compact` was a size adjective.
     One `variant` covers default, grouped, menu and table layouts.
  3. `Row`'s `open` was translated from `current` in four apps (`Notes`,
     `Tasks`, `Mail`, `Switcher`) and maps to `aria-current`, so it is now
     `current`. `Page` also gains `backLabel` via a shared internal `BackButton`
     with `Head`.
  Refused: splitting `List` into three separate components (all three variants
  share 95% of `Row`, `ListLabel`, ticking, and roving cursor behavior); and a
  compound Radix-style rewrite, which invited per-app layout drift.

- **Mounted screens and shortcut registrations own the window listeners.**
  `List`, `Thread`, `Page`, `Head`, `Panes` and `Bar` keep Vim scrolling and
  pointer-click button blur active even without shortcuts. `Feed` registers
  its own navigation keys. An overlay holds the listeners while open and
  blocks both behaviours behind it. The last owner removes the listeners.
  Attaching on import took focus from Whispering's shortcut recorder and
  claimed scroll keys in apps that only used the controls.

- **Route changes end a keyboard sequence.** The router clears the prefix
  when the hash changes, even on a page without a keyboard guide.

- **A list owns focus recovery only while a row has focus.** Pending rows
  keep focus. When the focused row disappears or becomes disabled, prefer
  the app's replacement cursor, then the next eligible row or the previous
  one at the end. Respect focus that already moved elsewhere.

- **Shortcut ownership lasts while a registration is active.** Read the
  current bindings when a key arrives. Re-registering whenever a command
  becomes busy changes priority and can send the second key of a chord
  to an unrelated command.

- **An open overlay owns its descendants' keyboard registrations by scope.**
  Dialog, Popover, Select and the mobile Sidebar drawer provide a stable scope
  through one Svelte context (`KEYBOARD_SCOPE_CONTEXT`). Opening activates it
  above earlier overlays; closing restores the one below. The three priority
  lanes (`transient`, `view`, `screen`) and registration order apply within that
  scope. The Sidebar's adjacent screen and Popover's trigger stay outside it.
  Dialog accepts `shortcuts` inside its own scope, and when it is the topmost
  overlay (`overlay.isTop()`) runs its scoped `Escape` handlers and stops
  propagation before Bits UI's `document`-level `Escape` listeners can close an
  enclosing Popover. Built-in Vim scrolling (`d`, `u`, `g g`, `Shift+G`)
  picks the scrollable target by
  focused ancestor first, then largest visible non-sidebar scrollable area (with
  no app-specific CSS selectors), arming `g` only when something scrolls.
  Refused: modelling overlays as a fourth lane (`lane: 'overlay'` + `opaque`),
  treating registrations newer than a barrier as its children, extra Svelte
  contexts for keyboard instances or default lanes (`setKeyboard`,
  `setKeyboardLane`), app-specific CSS class lists or one-parent hacks for
  scroll detection, and hidden retry timers in `offerUndo` (a toast on screen
  and the `Z` shortcut stay strictly 1:1).

- **CSS-hidden controls decline their shortcuts** (2026-12-11). `Button` and
  `Input` check `isVisibleControl(ref)` (`getClientRects()` and
  `checkVisibility()`) before handling their `shortcut` and return `false` when
  hidden. When `Panes` hides `.head-back` or `.page-back` side-by-side via
  `@container`, or hides an inactive narrow pane, pressing `Esc` or `/` falls
  through cleanly instead of activating an invisible control. `Head` also
  accepts `backLabel` (defaulting to `'Back'`) and `Panes` accepts `class`
  (e.g. `[--panes-side:13.5rem]`) so screens can use pure-CSS `Panes` drill-in
  without a JS drawer.

- **Every page palette comes from hue and tint.** Hue picks the app's colour;
  tint says how much of it the page holds, from neutral at 0 to fully tinted
  at 1. The same tint in light and dark preserves the app's identity when
  the mode changes. `palette.css` interpolates light lightness and chroma;
  dark lightness is fixed and only chroma scales. Full-tint light background
  drops to L .92 because near-white cannot hold that chroma at every hue
  inside sRGB. One dark lightness for every app keeps the approved charcoal
  background, including Mail. Apps still supply their primaries.
  `theme.test.ts` reads the shipped formulas and checks sRGB gamut and at
  least 6.3:1 text contrast at every 5° hue and .05 tint step in both modes.
  Refused: three named themes, per-app surface colours, and a second knob
  for dark lightness.

- **The [published-package rule](../core/README.md#releases) governs UI's
  build and pack too.** `@sveltejs/package` removes TypeScript and emits
  declarations. The CSS stays beside the shipped components so Tailwind's
  relative `@source` still finds them.
  Refused: asking each app to exclude this package from dependency optimization.

- **A screen is dense, quiet and truthful** (2026-12-09). Product screens are
  operational: they stand out by fitting the work, through hierarchy, words
  and states, not decoration. A screen shows only the activity and status its
  source actually reports, and no control implies a state that cannot happen,
  such as a button for an action the server refuses. A borrowed pattern keeps
  the app's verb: filling a draft and sending a message are different
  actions, so a button that only fills a draft is not Send. A choice records
  a decision; the server owns what it allows. Refused: decorating a screen so
  it looks designed. These came back from the ui-design skill's retired
  preflight and Product UI notes.

- **One `route` reads the hash for every app** (2026-12-09, tightened 2026-12-11). Notes, Messages,
  Twitter, Vocab and Zhongwen each kept the hash in their own state, decoded
  ids their own way, and Notes alone made a link change the screen inside the
  tap. `route` is that once, exposing `route.hash`, `route.params` (`URLSearchParams`
  after `?`, stripped before `route.segments`), variadic `route.href(...segments)`,
  and enforcing `HashHref` (`#${string}`) at compile time and runtime in
  `go`/`replace` so a missing `#` can never clobber `location.pathname`. An app
  still names its own paths. Refused: a router with patterns and parameters,
  since every app has a list and one kind of thing opened from it.
- **A busy button and a worded tick box are props, not markup** (2026-12-09).
  29 buttons swapped their words while working and some disabled themselves,
  set `aria-busy` or spun an icon by hand, each differently; `pending` does
  the three together. The words stay at the call site, since "Adding…" and
  "Sending…" differ. A pending button is `aria-disabled`, not `disabled`, and
  ignores presses itself: a truly disabled button drops keyboard focus to the
  top of the page, so pressing one from the keyboard lost your place. A
  pending `IconButton` hides whatever it holds, a glyph as well as an icon,
  for the spinner. Refused: `disabled` while pending, which is simpler and
  loses focus. Every tick box with words beside it was a hand-built
  `<label>`, the RadioGroup problem again, so `Checkbox` takes `label` and
  `description` and draws them as a radio option.
- **List, Thread, Feed, Page and Bar each own one screen behaviour.**
  A List holds choices. A Thread follows the newest Message until you scroll
  up. A Message with `variant="prose"` uses the full width for tables and code.
  A Feed keeps the keyboard cursor on a Post as you move with J, K or the
  arrows. Messages show clock time and posts show how long ago they appeared.
  A Page opens one item. A Bar holds the next actions or a `Reply`.
  Reply chips wrap onto new rows. A long label ends in an ellipsis so the
  reply box and Send button stay within the bar.
  `Reply` owns the keys. Enter sends with a real keyboard and
  adds a line on a phone, ⌘Enter always sends, and 1 to 9 picks a chip only
  while focus is outside any text box, since "2 pm works" starts with a
  digit. A chip marked `check` says "Check first". A pick appends by default.
  Apps that offer complete alternatives handle `onpick(text)` themselves.
  Comparing the final words cannot distinguish a pick from typing the same
  thing. Mouse and keyboard picks both leave the caret at the end.
  `sendLabel`, `sendShortcut`, `sendable`, `readonly` and `actions` let an app send
  something other than typed words, as a chat does with a recording,
  without the box changing shape. `sendShortcut` advertises an additional
  key the app handles, such as Space for recording; modifier+Enter stays
  available. The app owns that key because Reply does not know when a
  recording can start or stop.
  When a send opens the next conversation with a reply already in the box,
  the app moves focus to the list or a visible heading, so a second Enter cannot send it. `Panes`
  only arranges the blocks, and switches by its own width, not the window's;
  a Page's Back, and a Head's, is hidden only in the open pane while Panes
  shows both. The reply box's look
  is in `controls.css` under the names the chat apps' stylesheet already
  uses, so they look the same until they move onto `Reply`. Refused: a
  separate feed component, since a post and a message differ in one look;
  and a fifth block for the two-pane frame, which draws nothing.
- **A sidebar is its own part, beside whatever the screen is; Panes stays
  layout only** (2026-12-09). Mail has views above its emails and Codex has
  areas above its chats. `Sidebar` is that level and one behaviour: a `<nav>`
  column when it is itself 64rem wide, and behind a `SidebarButton`
  otherwise, where it slides over the window as a modal `<dialog>`. The
  browser's `showModal()` gives what a drawer needs and a popover does not:
  the page behind is out of reach, Tab stays inside, Escape closes, focus
  returns to the button, and the backdrop swallows the tap (a popover's
  backdrop lets it through to whatever is under the finger; a press on it
  is kept from moving focus, so the button gets focus back there too).
  Opening puts focus on the `aria-current` place. A press on a link inside
  closes it and moves focus to the first `List` beside the sidebar, at its
  one Tab stop, not back to the button, where Enter would open it again: the
  next arrow moves through the new place's rows and Enter opens one. When
  the new place's rows come later, the list takes focus as they arrive;
  with no list, what is beside the sidebar takes it. `nav` is handed
  `close` for a row that is a button. The sheet keeps the safe-area insets, is `100dvh` high and
  contains its overscroll; it slides in unless motion is reduced. The three
  widths fall out of two parts each measuring itself: at 64rem the Sidebar
  is a column and the Panes inside it still have 50rem; under that the
  Sidebar is behind its button, and Panes goes one at a time at 48rem as it
  always has. What goes in it is `List`, `Row` and `ListLabel`; shadcn's
  twenty sidebar parts come to these two. Refused: a `places` pane on
  `Panes`, which was built first and grew Panes from three props to eight,
  three of them (`fill`, `head`, `under`) only to make Mail fit; a native
  popover, for the reasons above; a rail of icons, since views and areas
  have names and no icons; folding it away on a wide screen, ⌘B, a saved
  state, left or right and variants, which nothing needs; and a swipe from
  the left edge, which on an iPhone already means Back.
- **A problem's weight follows its place** (2026-12-10, replacing "a warning
  is a line, not a tinted box" of 2026-12-09). Beside content, such as a
  list's warning over its rows, a problem is a line: `State kind="warning"`
  pairs muted text with one 8px amber dot beside the first line and
  announces it politely. A pane centres the dot above the text. Adjacent
  warnings used to share what looked like one long border, and wrapping
  the text made that border more prominent. A failure uses red words. In place of the content of
  something opened, such as a recording with no words, it is a box at the
  top of it, the same box for a warning and a failure, since it is the
  thing's whole content and a line would read as a footnote. An empty
  screen is the centred `pane`. Whispering keeps this box in
  `ResultAlert` until another app needs it. Refused: Mail's tinted box for
  a warning beside content, which made a warning heavier than a failure;
  and a line for everything, which left an opened thing that failed with
  only a footnote.
- **A popover is 24rem wide and scrolls; holding only a List it is a menu**
  (2026-12-09). Every popover in the home set its own width, and none used
  the old 18rem. The panel is `min(24rem, 100vw - 1rem)` wide, no taller
  than the room the screen leaves, and scrolls inside. When a `List` is all
  it holds, it hugs the list (4 of padding, as wide as its rows from 10rem
  to that cap). It reads its content rather than taking a `menu` prop,
  because Mail's view menu steps from a list to a form in one popover.
  Refused: a `wide` option, which one popover needed.
- **A Disclosure's summary hangs its padding outside the column**
  (2026-12-09). The summary keeps 12 of padding for its hover fill, set in
  12 with a negative margin, so its arrow and its body line up with the text
  above and below; the body stacks what it holds 4 apart. Every Disclosure
  sits inside 12 or more of padding, so the fill is not clipped. Refused:
  indenting the body to the summary's words, which Mail did by hand while
  Flights pulled the whole Disclosure out.
- **The window is a class an app names, not a part** (2026-12-09).
  `app-window` is the full-height column, clear of the notch and the side
  insets, with the page behind it held still; twelve apps wrote it by hand.
  It is not on `Panes`, because Messages, Instagram and Bots put a strip
  above theirs, and a feed that scrolls the whole page does not use it.
  Refused: a `<Window>` part, a tag that would only carry a class.
- **Every pane's top strip is a Head, one look everywhere** (2026-12-09).
  Fourteen apps drew their own strip, so heights, borders and Back differed
  from screen to screen. `Head` is one: always a line under it, at least 56
  high, sticky to whatever scrolls it; Back in words ("Back" with a chevron)
  or what `start` holds, such as the `SidebarButton`; the title in words as a
  one-line heading or an app's own mark and name as a snippet; `meta` always
  on its own line under the title, on a phone and a computer alike; buttons
  in `end`; and `under`, a second row across the full width, for a search
  box or steps between messages. `about` turns a title in words into a
  button that opens a panel, as a chat's details do. Head sets its
  scroller's `scroll-padding-top` to its own height, so the arrow keys never
  park a row under it. Back is hidden only in the open pane while `Panes`
  shows both, as a Page's is, and shown everywhere else; a screen outside
  Panes decides for itself whether to pass `back`. Refused: an icon-only
  Back, which reads as a menu on a phone; meta beside the title on a
  computer, which made a strip one height in one app and another elsewhere;
  and a `level` or `size` prop, which no two apps asked for alike.
- **A row has five places, and an app fills them without laying them out**
  (2026-12-09; `end` 2026-12-10). Start, title, corner, detail, end.
  `start` holds an avatar or a box, such as the tick box or Tasks' Done; the
  title is the row's children; `corner` is the top-right, for a time, a
  count or a pill; `detail` is one more line; `end` is the one action a row
  may hold, such as Copy. The whole row is one thing you press: its button's
  press target stretches over the row, and a box in `start` and the action
  in `end` sit above it, beside the button rather than inside it, because a
  button cannot live inside another or inside a link. `end` is a column a
  `ListLabel`'s action shares: 40 wide at least and 4 from the edge, and
  once any row in a list has an action every row keeps the column's room, so
  every icon, a day heading's trash among them, lines up by construction and
  the corners do too. A bare `IconButton` there is 32 across with 40 to
  press, so a row with an action is no taller than one without. The row
  hands its action the `tabindex` of the row's own button, so the list stays
  one Tab stop and Tab from a row reaches that row's action. This replaces
  the rule that a row's one control sits at its start: Whispering's Copy is
  something you grab without opening the row, and at the start it pushed
  the words over, while inside the corner it was a button inside a button.
  Refused: the action inside the row's button, which is invalid HTML; and
  an end column only on rows that have an action, which let icons and
  times drift by a column's width. Before, 25 of 28 rows passed their own layout
  classes, so the time sat in a different place in every app. A Row takes no
  `class`, and a List none either: `class`, `itemClass`, `lead` and `trail`
  on Row, and `class`, `divided` and `density` on List, went once the last
  app had moved (2026-12-09), so svelte-check refuses them. Refused: keeping
  them for good, which keeps the layout in the apps.
- **a home's design-rules test also counts what an app still lays out itself**
  (2026-12-09): a raw `<li>` in a screen, which is a row built by hand; a
  fill on something pushed to one side, which is the app's own bubble;
  `flex-col`, `grid-cols-` or `truncate` on what sits inside a `Row`; and
  every rule in the app's stylesheet after its palette. Before, only look
  was counted, so Mail's sheet, which lays a whole screen out, scored 6.
  The counts may only fall, and one at zero is strict. `RowButton` is folded
  into `Row` and no longer exported: its uses outside a row were suggested
  replies, which became chips. Refused: a fixed budget of rules per app,
  which would be a number to argue with; the baseline is what each app has.
- **A list arranges its rows one of two ways: the detail under the title, or
  beside it, dropping to under when the pane is narrow** (2026-12-09).
  `variant="table"` is the dense one-line list with a hairline between rows,
  for mail and word lists; the title's column is 11rem unless the list sets
  `--list-title`. It drops by a container query on the list, so it follows
  the pane's width. The list owns stacking. Each caller controls how much
  detail to show in its own snippet. Group headings are `ListLabel`s
  inside the one list, so the arrow keys cross them.
- **Use `variant="grouped"` for short queues you work through by section** (2026-12-13).
  Tasks has a checkbox and Drafts has a Send button beside the row that opens
  the prompt. Adjacent rows share a background with an inset divider. A
  `ListLabel` starts a new section. Use a plain Button in `end` for short
  actions. The widest action sets the column width. If actions change as
  you work, give the buttons a common minimum width to keep prompts from
  rewrapping. The list keeps its
  direct rows so selection and keyboard movement cross headings. A wrapper
  per section would split that movement. A separate pill for each row made
  its action harder to distinguish. Headings alone do not imply grouping,
  since an inbox can have date headings in one long stream. Keep long,
  paginated lists flat for scanning.
- **Ticking is the list's: the box, x, shift-click, Escape and the set of
  ticked values. What a tick means, and what is done with them, is the
  app's** (2026-12-09). `bind:ticked` turns it on; the set is replaced on
  every change, never changed in place. The box is out of the Tab order, so
  the list stays one Tab stop: x ticks the row the keyboard is on. A
  shift-click gives every row from the last one ticked the state the clicked
  row turns to. Escape unticks everything, and is left to the app when
  nothing is ticked. A row with `tickable={false}` keeps the box's room. A
  box that changes the thing itself, as Tasks' Done does, is the app's
  Checkbox in `start`. Refused: the list
  knowing about "select all", which in Mail reaches rows that are not
  loaded.
- **A row is handed the timestamp and words it: the time today, the weekday
  within a week, the date before that** (2026-12-09). `when` on a Row is
  what `when` on a Message or Post is: the app's timestamp, or words shown as they
  are. The row puts it last in its corner, after any count or pill, and
  `brief` in `when.ts` words it on the same days as a conversation's
  `clock`, without the time after the day, since a corner has room for one
  of the two. Before, Messages, Instagram and Notes each carried the same
  ten lines, Mail had a rule of its own, and the chat apps wrote "Dec 9,
  4:27 AM", which cut their titles to a word. Codex still hands over the
  time alone for a row under a day heading. Refused: exporting the wording
  for apps to call, which leaves the `<time>` element and its place in the
  corner to each app.
- **What the apps asked of the blocks once all had moved** (2026-12-09).
  Each was a workaround in one app, and is now the block's, because other
  apps needed the same; a block takes no option that only one screen uses.
  A sidebar's links use `List variant="menu"` for small text. Unified uses 36px rows
  with 12px on each side. Product keeps navigation compact at 32px with 10px on each side. `List` handles x and
  Escape from anywhere when `ticked` is bound (originally via an exported
  `tickKey` method, retired once `List` joined the keyboard stack directly). A row's
  tick box is named by its title and its detail, so two emails from one
  sender have boxes with two names. A `<small>` in a `detail` is its quieter
  second part and stays quiet on an unread row, as a Page's `lede` already
  read a `<small>`. `done` strikes a row's title through. A Bar reads `--safe-bottom` for the room it keeps clear of a
  phone's home indicator; a tab bar under it that already keeps that room
  sets it to `0px`. A picture alone in a Message or Post is capped at 28rem; in a
  grid the cell sets the height. Stepping to a post taller than the room it
  has shows its top. In a conversation, what sits between messages and is not
  one (a State line, a panel, a heading) keeps 8 above and below, as a Message with
  `variant="prose"` does.
- **A pill is a Tag in a row's corner; a chip is a larger pill you press**
  (2026-12-09). The tinted pill is the `second` tone Tag already had; there
  is no new tone. A chip is 32 high, a flat tinted button, filled with the
  app's colour, thinned, while it is the one chosen: the prepared replies
  above a reply box. `Filters`, the chips above a list that narrowed it,
  went once Mail's views moved into the `Sidebar` and nothing else used
  them; a switch between two or three is the `SegmentedControl`.
- **A part is one tag that takes what it shows as props; it is split into
  pieces only where callers arrange the pieces differently** (2026-12-09).
  Every Select in every app was the same four tags, with the trigger's text
  looked up by hand, so `Select` takes `label`, `options` and `bind:value`,
  shows the chosen label itself, and takes `icon` and `class`; its eight
  files, four of which no app used, became one. `Popover` likewise: five
  of its eight triggers were a plain Button built by hand from
  `buttonVariants`, so its button is a Button by default and `buttonVariants`
  is no longer exported. `RadioGroup` and `SegmentedControl` take `options` too:
  every app drew each radio's row by hand, and every switch guarded
  against bits-ui leaving nothing chosen, so the row and the guard live
  here, and choosing a switch's chosen side again sets it again, which Mail
  reads as back to the list of senders. The single `Toggle`, which nothing
  used, went. `Field` replaces `Field.Group`, `Field.Field`, `Field.Label`
  and `Label`: each call site paired a label's `for` with an `id` by hand,
  and Flights also wired `aria-invalid`, `aria-describedby` and an error
  line for every box, so a field now links its control through context and
  shows its `hint` and `error` itself. Tooltip lives inside `IconButton`,
  its one user, which already brought its own provider, so the two apps'
  outer `Tooltip.Provider` went with its five files. Refused: keeping
  shadcn's pieces for a flexibility no call site used.
- **A screen has one import, `@epicenter/ui`, and each part is one file named
  for it** (2026-12-09). The folder per part, its `index.ts` and the
  `<part>` import were shadcn's install layout; an app wrote up to ten
  import lines for one screen. `package.json` exports only the index, the
  contract and the palette, so a deep import fails, and marks the package
  free of side effects but for its stylesheets, so a
  screen's bundle leaves out the parts it does not use: without it the
  design preview loaded `Toaster`, whose `mode-watcher` reads
  `localStorage` on load and failed in the sandboxed preview. The Button's
  `tailwind-variants` became a plain lookup and shadcn's `WithElementRef`
  type helpers plain types, and `tailwind-variants` left every
  `package.json`.
- **Components are written here on bits-ui, not added with the shadcn
  tool** (2026-12-09). Nothing here looks like shadcn any more: the look,
  the variant names, the one size and parts such as `List` and `State` are
  ours, and what remains of shadcn is the file layout. `shadcn-svelte add`
  would write a component in shadcn's look and names, or over one already
  edited, so `components.json`, which only that tool read, went. Refused:
  keeping it for a future `add`, which no commit had used since the folder
  was made.
- **An app names what a thing is; the shared pieces decide how it looks**
  (2026-12-06). The controls already worked this way, and every
  inconsistency the audits found sat one level up, in lists, loading and
  empty lines, headings and text sizes that each app built from Tailwind
  classes. So those are shared pieces too: `List` and `Row`, `State`,
  `Disclosure`, `Tag`, and four kinds of text. Body text is 16, the size of
  what you type into a text box and of a list row, so reading and typing
  match. Small print is 13, navigation and table rows 14, and a page title 24.
  A Row's current, cursor, ticked and unread looks are
  the same in every app. A row is one shape, its tick box and menu
  included: open is the on fill, ticked a faint tint, and the keyboard's
  place the focus ring, all painted on the whole row and never on its
  button alone, which had drawn an oval that skipped the tick box.
  Hover and press are of the whole row too, and a row whose button has
  keyboard focus is the keyboard's place, so a focused row shows one
  ring, not the row's and its button's (2026-12-08).
  A `State` under a page title is a line right below it; `pane` is only for
  a whole pane with nothing else in it, such as the reading side before a
  chat is picked, and sits in that pane's middle. Drift is caught by a test, not an audit:
  a home's design-rules test counts what each app still styles itself and fails
  if a count rises. Refused: an app's own text sizes, colours and corners,
  which is where every difference between apps came from.
- **Ask the list for a destination before moving focus** (2026-12-13).
  `list.rowAt('next')` reads a value in mounted order across headings,
  skipping disabled rows. First and last go to the ends. Next and previous
  stop there. Without a cursor they start at the first and last enabled row
  respectively. Before removing or regrouping a row, read
  `list.rowAt('replacement', id)` for the next enabled row, falling back to
  the previous one. It returns undefined when there is no neighbor or the
  original row is missing. The app decides whether to focus a row with
  `focusRow`, keep focus in a dialog or focus the next checkbox.
- **Every list keeps the keyboard's place; the ring shows only once you
  have been in the list** (2026-12-09). Focus says which pane you are in; the
  list's `cursor` says which row. A row without a `value` makes one up, so no
  list opts out: every list is one Tab stop, landing on the cursor, or on the
  open row before there is one. Focusing or clicking a row's button makes it
  the cursor; the arrow keys, Home and End move it, passing over a row that
  is switched off, and focus follows only if it was already in the list. The
  cursor remembers the position even when focus leaves the list.
  Only a visible focus target gets a ring. An app's own
  letter keys, such as Mail's j and k, set the bound `cursor` and the list
  does the rest. A tick box is the List's, in every row's `start` and out of
  the Tab order, Mail's included (2026-12-09): x ticks the row the keyboard
  is on. A box an app puts in a row's `start`, as Tasks' Done box is, is the
  app's to take out of the Tab order on rows that are not the cursor; a
  row's `end` hands its action that `tabindex` (2026-12-10). In
  high contrast, open is a bar down the row's
  start, so it and the cursor can be told apart on one row. The list counts
  the rows that carry the cursor with a plain number, not state: a row
  uncounts itself in an effect's teardown, where Svelte reads state as it was
  before the change, so moving the cursor up made every row a Tab stop again.
  Before, only a list whose rows carried a `value` kept a place, which was
  Mail's alone; in every other list each row was a Tab stop, so reaching the
  reply box meant tabbing past every chat. Refused: the cursor being focus
  itself, which would pull focus out of the message being read on every j;
  and a ring from the first paint, which ringed a row in every sidebar before
  the keyboard had been near it.
- **Every app names two colours: its own and a second, which is the ink
  unless it names another** (2026-12-06). The second colour is for what
  deserves the eye without being a control or a status: a `Tag` such as a
  price that dropped, a count, a chart's second line. The 24px mark keeps a white front disc on a
  black squircle in both themes. The upper-left copy uses the app's
  `--primary-bright` (falling back to `--primary`). Changing the second
  colour or the text ink leaves the mark alone. It never fills a button, row or text box, so pressing and choosing
  look the same in every app. It is never red, amber or green, which mean
  failed, warning and done everywhere. Refused: a third colour, which would
  have no job of its own.

- **Published from the library; a home runs a packed copy before npm does**
  (2026-12-09). The parts began as one copy in the owner's home (2026-12-04:
  nine apps had held the same twenty folders, so a button was nine edits).
  They moved here so Whispering and any home can share them, under the same
  release rules as [`@epicenter/core`](../core/README.md#releases): a home
  takes the file `bun pm pack` made, in its `vendor/`, and npm gets those
  bytes only after that home has run them. A change to a part is made here.
  Each app supplies its hue, tint and primaries, which make Mail look like Mail.
  Refused: a registry; restyling through the theme alone, which can change
  a colour but not depth, movement or a box that fills as you type; and
  restyling from outside with `data-slot` selectors, which cannot tell one
  kind of button from another.
- **The control language is plain CSS in one file, and only the components
  wear it** (2026-12-04). The rule itself is in
  the home's apps README. A raised button is one
  element: it moves itself, and its copy (a shadow) and its hit area stay
  put. One lift value places the face above the surface and gives its shadow
  the same depth: 4 at rest, 6 on hover and 0 while pressed.
  The focus ring follows the face and shadow with an even gap, while the
  click target stays still through both movements.
  Refused: separate step and press values that must be subtracted to find
  the lift; using the stationary click target for the focus ring, which
  leaves unequal gaps as the face moves; an inner element for the face, which every caller's markup
  would then depend on.
- **Sizes are on a grid of 4, and the hollow is soft** (2026-12-05). Steps
  are 2 and 4. A control is 40 high; the raised button's face is 40 too, standing 4 above the line on its copy, so beside a text box or a flat button
  the two end on the same line and the raised one is plainly higher. A tick box is 20 with 2 clear
  around it. The hollow is the page 4% darker in light and 6% lighter in
  dark, and its edge is the text colour at about a quarter strength. That
  edge is fainter than the 3 to 1 usually asked of a control's outline; the
  hollow's fill and the placeholder words carry it. Refused: the 5% and 22%
  hollows with a 3 to 1 edge, which shipped first and read as heavy grey
  boxes, most of all a column of tick boxes in Mail.
- **`.app-mark` is the app's sign beside its name** (2026-12-05): a disc in the
  text colour in front of its copy in `--primary`, 24 across. Beside it, the
  app's name is `app-name`, 20 and bold, sized to the mark and the same in
  every app; it is not a page title. An app has no
  coloured bar. Refused: a gradient bar per app, which spent a strip of every
  screen on a name.
- **One keycap, and a failure is red** (2026-12-06). `base.css` draws every
  `<kbd>` once, in the colour of what holds it, so a key inside a raised or
  bare button is never greyed; an app adds only spacing or hides it. A keycap
  hides where nothing can hover (`hover: none`), since it means something
  only where there is a keyboard; words that explain keys, such as Mail's
  shortcut hints, are the app's to hide whole. Every placeholder is muted,
  once, in `base.css`, a plain `<textarea>` included. Refused: hiding keycaps
  by pane width, which hid them on a narrow laptop window and showed them on
  an iPad.
  Before, there were four keycap looks and Messages greyed the E inside its
  Archive button. A message with `role="alert"` is in `--destructive`, set once in
  `app.css`, and a button offered inside it keeps its own colour; a wait or
  an empty result stays muted, so a failure never reads as help. The
  Filled labels (badges, chips) are fully round, like everything filled.
  A disabled text box or picker keeps its hollow and greys its words
  instead of fading whole. Popovers, menus, tooltips
  and the multi-line box hold things, so their corner is 16; a menu option
  is a 40 control and fully round, and the one under the pointer takes the
  bare hover tint. Anything you can tab to draws the one 2 px ring in
  `--ring`, controls or not. In high contrast, what is on carries an
  outline because fills vanish there; with reduced motion, menus and
  dialogs appear without zooming.
- **A Button names its job in one of five variants.** The everyday
  button is `default`, a faint tint. Use `primary` for Save and
  `raised` for the tactile Send action. `plain` is bare and recedes: Cancel, Back with words, Clear
  selection. `danger` is a pale red pill with red words, used on Delete or
  Remove, and on the confirm of any dialog that still asks first, so a
  dangerous action looks the same from first press to last. It matches the destructive
  wash of shadcn's new-york-v4 style. A destructive action is never
  `primary` or `raised`: the raised look invites a press, and the dangerous choice
  should not be the most inviting one. Before, the variants were shadcn's names (`default` raised,
  `outline` and `secondary` one tinted look, `ghost`, `destructive`), so
  the everyday button had to name a look and two names meant one thing.
  Refused: red only in the confirm dialog, as a dark face on a red copy,
  which invented a look nothing else used; a separate `danger` boolean
  beside the variant, which allows a raised red button and makes two
  props to read; and `main` and `quiet` as names, which describe weight,
  not the job.
- **A deletion happens at once and offers Undo** (2026-12-08). Pressing a
  `danger` Delete or Remove deletes, moves focus somewhere sensible (back
  to the list, or the next row), and calls `offerUndo`: a toast that says
  what went, such as `Deleted 你好`, with an Undo button for eight seconds.
  The visible toast owns `Z` at view priority so a screen refresh cannot
  redirect it to another undo. Dismissal returns the key to the screen.
  Undo writes the thing back with the same id, content and place, through
  an action that refuses when something already took its name; it never
  works by holding the deletion back in the browser, so another device or
  an agent sees the record gone at once and back once Undo is pressed. The
  toast is announced politely and Alt+T moves focus to it, so Undo is
  reachable by keyboard. A thing that cannot be written back exactly, such
  as a word whose file did not fit its fields, is deleted with the same
  message and no Undo. Refused: an "Are you sure?" dialog before each
  deletion, which asked every time for a mistake made rarely, trained a
  reflex press of the confirm, and could not help once it was pressed.
  With no confirm left, `AlertDialog` was deleted (2026-12-09), with
  `Alert`, `Loading` and `Empty`, which `State` had replaced.
- **Where there is no Undo, one dialog asks first** (2026-12-10). Some
  actions cannot be written back: Whispering deletes a recording's audio
  from disk, and a day's heading deletes all of them. Those ask with
  `confirm()`, which opens the one `ConfirmDialog` an app mounts, as it
  mounts `Toaster`, and answers true or false. It opens with focus on its
  confirm button, a `danger` Button in the action's verb, so Enter confirms
  and Escape cancels, and focus goes back to what opened it. It is built on
  bits-ui's `AlertDialog`, which keeps Tab inside and the page behind out of
  reach. Everything that can be written back still deletes at once and
  offers Undo; the dialog is not a second way to do that. `confirm()`
  throws when no `ConfirmDialog` is mounted, since nothing could answer.
  Refused: a dialog drawn at each call site, which repeats its markup and
  its focus handling; an `onConfirm` that keeps the dialog open while it
  works, which the app's own failure message already reports; and bits-ui's
  default focus on the dialog itself, where Enter did nothing, as it did in
  Whispering until 2026-12-10.
- **Keep feedback clear of the reply box.** Mount one `<Toaster />`. Show one
  toast for four seconds with a close button. Centre it above the bottom safe
  area, or below the visible header when a Reply, Bar or keyboard occupies the
  bottom. Keep recovery actions available in the conversation after it fades.
- **A button is 40 high, and an icon is `IconButton`** (2026-12-08). Every
  Button is 40 high with 16 either side; there is no size prop. A button
  that shows one icon is `IconButton`: 40 square, fully round, bare unless
  it is `primary`. Its `label` is required: it is the button's accessible
  name and the tooltip a pointer shows on hover, so no icon goes unnamed.
  It brings its own tooltip provider, so an app adds nothing to use it.
  In a row's or a list heading's `end` a bare one is drawn 32 across and
  keeps 40 to press, so a dense row does not grow (2026-12-10).
  `shortcut`, such as `Esc`, puts the key in the tooltip as a keycap after
  the label and sets `aria-keyshortcuts` unless the caller set it.
  Used as a popover's or menu's trigger, the caller's props win over the
  tooltip's, so the button keeps the popover's `id`, `data-state` and
  `aria-expanded`; handlers from both still run, the tooltip's first.
  An `IconButton` existed before and was deleted while unused, because
  `size="icon"` did the same job; now `size="icon"` is gone, so there is
  one way to make an icon button and it always has a name. A list `Row`'s
  button holds a few lines of words, bare, with a corner of 16; `RowButton`,
  which drew the same for a suggested reply, went when replies became chips
  (2026-12-09). Refused: the
  36 `sm` size, which was a second height to reason about beside a 40
  text box, and keeping `size="row"` on Button, which was the only size
  that changed alignment, wrapping and corner rather than height. Toggle,
  SegmentedControl, Select and Switch lost their unused `sm` too (2026-12-09).
  svelte-check refuses an old variant name or a `size` on a Button, so no
  test repeats it.
- **A tooltip never carries meaning** (2026-12-09). A phone has no hover,
  so words only a tooltip shows are words a phone never shows. A `Button`
  with words has no tooltip; its words are its name. An `IconButton`'s icon
  stands alone only when it reads without the label (close, add, search,
  settings, theme); otherwise the button gets words. A tooltip may add a
  keyboard shortcut, since shortcuts exist only where hover does. A toggle
  keeps one label and states its state with `aria-pressed`: "Pin", pressed
  or not, never "Pin" and "Unpin". What a button sends, deletes or costs,
  and why it is disabled, goes in visible text beside it or in its
  confirmation. Moved here from the ui-design skill, since it is how every
  screen behaves.
- **A disabled button loses its fill** (2026-12-08). A disabled `default`
  or `danger` button has no tint and faint words (`--muted-foreground`); a
  disabled `plain` button has faint words; a disabled `primary` lies flat,
  with no step and no copy, a faint face and faint words. The rules are in
  `controls.css`. This reverses the earlier rule that a disabled button
  only greys its words: with its tint, or its step and copy, kept, a
  disabled button looked much like one that works.
  Refused: fading the whole button, which also fades its focus ring and
  icon into the page.
- **On is level and filled with the app's colour, thinned; it is never raised** (2026-12-04).
  A toggle that is on, or a button that is the one chosen of a few,
  is a flat button filled with 26% of `--primary` over the page (mixed in
  oklab, so a grey page does not drag the hue round), which is plainly
  stronger than a tint in every palette; the old `--accent`, since removed, was not (2026-12-06). Refused:
  showing the chosen one as a raised button, which says press me about the
  one thing that does nothing when pressed. a home's design-rules test fails on
  a Button or IconButton that is `primary` beside `aria-pressed` or
  `data-state` (2026-12-09, after Codex's area chips raised the chosen
  one). The rule is a test, not a type: a type refusing `primary` with
  `aria-pressed` also refused a Send that steps between `primary` and
  `default`. A `danger` button is never on, so the on fill does not spare
  it.
- **Pressing changes depth, never colour** (2026-12-09). Pressed, anything
  sinks 2 (a shadow along its top edge, and its words ride down) and keeps
  its own fill, a shade deeper: the deeper fill its hover shows. A grey
  button goes a darker grey, a `danger` button a stronger red, and an on
  button or a ticked or open row keeps the app's colour. The raised key,
  the tick box and the two-way switch already worked this way; flat buttons
  and rows were the odd ones out. Before, every flat button and row swapped
  its fill for the grey hollow of an empty text box while held, so Delete
  went grey at the moment you pressed it, and an on button lost the app's
  colour. That broke the rule that a dangerous action looks the same from
  first press to last. Refused: the grey hollow for every press, which
  reads as sinking only on a button that was already grey.
- **Use links for destinations and SegmentedControl for a choice within a page.**
  `Nav` underlines the current link. A filled segment still means a local choice. The current page
  comes from the caller's route, so a nested page can keep its section lit
  even when the link goes back to a remembered page. Native anchors preserve
  Tab, copying a link and opening in another tab. There is no second selection
  to synchronize with Back.
- **Group related options on a shared background.** Unified gives one
  selected value a distinct surface within a 3px inset. Keep label weight
  steady when selection moves. Arrows move focus, Space or Enter chooses.
  Choosing an active segment again can return to a parent list. Reserve
  links for destinations with their own address. Compact density uses the same selected state.
- **A radio and a switch are the tick box's hollow; a Select's button is the
  text box's** (2026-12-04). So there are three looks to learn, not seven. A
  date box cannot tell CSS it is empty, so Input marks it `data-empty` while
  it holds no date, and it is hollow like any other empty box.
- **Regular and compact density share one set of state rules.** Components own
  semantics, keyboard handling and state. `controls.css` handles layout,
  focus and hit targets. The compact entry imports the default theme and overrides
  spacing, type and corner sizes. Navigation starts a quarter rem below
  control height. Press depth is half the primary key lift so a flat key
  also removes press travel. Field padding exceeds row padding by an eighth
  rem so changing the root gutter preserves their inset difference.
  Deriving these defaults keeps the two appearances from drifting while
  allowing an explicit override of any one measurement.
  Keep the button face and row colours
  local so they can read the nearest primary and grouped card surface.
  Fields combine the appearance's shadow shape with their local edge colour
  for hover and validation. List navigation and Sidebar breakpoints stay
  the same in both appearances.

  The switcher fills the height left by its inset. Give the options room
  for their labels as the outer control shrinks. Navigation rows use
  their own minimum so wrapped text can grow. Table rows share that minimum
  and cap their vertical padding at 6px. Standard rows and choice labels
  use the control height and inset so text and ticks line up with fields.
  A textarea starts at two lines plus those same insets.
  Use `gap-(--control-gap)` between adjacent controls.

  Product gives buttons and fields 10px corners inside 12px containers.
  A lighter outline separates controls from the page while the keyboard
  focus ring keeps its contrast. Navigation stays compact at 32px.

  | At a 16px root | Unified | Product |
  | --- | ---: | ---: |
  | Control height | 40px | 36px |
  | Button side padding | 16px | 12px |
  | Field and switcher option side padding | 14px | 12px |
  | Switcher inset | 3px | 2px |
  | Switcher option height | 34px | 32px |
  | Navigation and table minimum height | 36px | 32px |
  | Row side padding | 12px | 10px |
  | Standard row and choice label vertical inset | 8px | 6px |
  | Gap between controls | 8px | 6px |

- **A pane's width is one number the caller owns; the handle only changes
  it** (2026-12-18). `Resizer` binds `size` in pixels and draws nothing but a
  hit area on the pane's edge. The layout reads the number, so a pane keeps
  its own default (a reading measure, a clamp, a breakpoint that stacks it)
  until someone drags, and Enter or a double click hands the width back. It
  is ARIA's window splitter, a focusable `separator` with its value, and it
  turns frames off during a drag so an iframe cannot take the pointer.
  `remember` stores the width per name in `localStorage` and falls back to a
  width for the visit when storage fails. Refused: PaneForge, which
  shadcn's Resizable wraps, because it owns the whole layout in percentages
  and fights panes that stack on a phone; CSS `resize`, which iOS lacks and
  which puts the grip in a corner; and a handle between the panes, which
  needs a column of its own in every layout that uses it.
