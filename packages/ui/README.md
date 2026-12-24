# @epicenter/ui

The buttons, text boxes, tick boxes and other small parts every app's screen
is built from, kept once, so a fix to focus or validation reaches every app.
Native HTML, [Bits UI](https://bits-ui.com) and [PaneForge](https://paneforge.com)
provide the underlying behaviour. The kit follows [shadcn-svelte](https://shadcn-svelte.com)
for familiar controls. The [three layers](#three-layers) explain where Epicenter
changes a default or provides a component of its own.

[Browse Epicenter UI](https://epicenter.so/ui/) or run `bun run gallery` in `packages/ui` and open `gallery/dist/index.html`.
Search for a component, try the example, then choose **Svelte** to copy the
file that runs it. The gallery builds from the public package and
`theme.css`. It works offline and stays outside the npm package.

| Path | What it is |
| --- | --- |
| `theme.css` | Loads `base.css` and `palette.css` |
| `base.css` | Tailwind, fonts, shared colours, focus rules and `controls.css` |
| `palette.css` | Seven page colours calculated from hue, tint and optional surface softness in both modes |
| `controls.css` | Screen patterns, raised actions and shared state rules, the window an app fills (`app-window`), the mark beside an app's name, the group heading (`group-label`) and a toast's action button |
| `Nav` | A short row of equal-width destination links. Supply a navigation `label` and `links` with unique labels, hrefs and a `current` boolean derived from the route. |
| `DropdownMenu` | Attach a list of commands to a trigger. Handle each command with Item’s onSelect. |
| `InputGroup` | Combine an input or textarea with icons, text and buttons inside a single border. |
| `Label` | Name a control with a matching for and id. Use Field.Label inside a form field. |
| `Progress` | Show completion with value and max (100 by default). Pass null while the total is unknown. |
| `Separator` | Divide adjacent groups horizontally or vertically. |
| `Table` | Present rows of comparable data with column headings and a caption. |
| `Tooltip` | Add a short hint on hover or focus. Wrap related triggers in a Provider. |
| `Button`, `IconButton` | Things you press. `Button` holds words and has six stock variants plus raised. Omit the variant for the flat main action (`default`). Use `outline` for bordered actions, `secondary` for filled supporting actions, `link` for text actions, `ghost` for bare actions, `destructive` for removal and `raised` for a tactile action such as Send. `pending` marks it busy, greys it and ignores presses while keeping focus, and shows a spinner in place of its icon (an `IconButton`'s whole content); its words stay the caller's ("Adding…"). `IconButton` holds one icon, ghost by default, with the same variant choices, and names it in a tooltip. |
| `ToggleGroup` | Choose a view or toggle independent options. Use `Root` with `type="single"` or `type="multiple"` and an `Item` for each value. |
| `Tabs` | Show one panel at a time. Inside `Root`, put each `Trigger` in a labelled `List` and pair it with a `Content` of the same value. |
| `ButtonGroup` | Join related actions, such as Previous and Next, inside a labelled `Root`. Optional `Text` and `Separator` label and divide the actions. |
| `Input`, `Textarea`, `SimpleSelect`, `Select` | Things you fill. Input accepts file binding. Use `SimpleSelect` for a list of labels. For richer rows compose `Select.Root`, `Trigger`, `Value`, `Content` and `Item`. |
| `index.ts` | The whole of what an app may use, imported as `import { Button, Field, Input } from '@epicenter/ui'`. Import compound parts such as `Tabs` as a namespace from the package too |
| `Checkbox`, `RadioGroup`, `Switch` | Put each `RadioGroup.Item` in a label inside `RadioGroup.Root`. Bind the value on Root and use `class="flex flex-wrap"` for a row. Use `aria-labelledby` on the group to reference its visible label. |
| `ListHeader` | Tools above a List. Put a checkbox in the optional `start` snippet and search or actions in the body. Use it alone or as the contents of `Head`’s `under` snippet. |
| `List`, `Row`, `ListLabel` | Things to pick from. `<List label="Notes" variant="default \| grouped \| menu \| table" bind:cursor bind:ticked more={…}>` holds `Row`s and `ListLabel` headings. `variant="grouped"` puts a surface behind each section with a shared action column. `variant="menu"` is a secondary list with normal list semantics and lower keyboard priority than the main list; `variant="table"` is the 1-line columnar triage list with hairlines. A `Row` has five places: `start`, title (children), `corner`, `detail`, and `end` (handed `{ tabindex }`). `current`, cursor, ticked, unread and `done` are built in. `ticking.ts` is the rule for x, shift-click and Escape |
| `Thread`, `Message`, `Gist` | Conversations read in chronological order (oldest at top, long prose opens at its start): `<Thread label="Messages" older={…} top={…}>` holds `<Message variant="received \| sent \| prose" who when reply reactions images status above below>`. `Gist` is the summary line at the top of a thread |
| `Feed`, `Post` | Top-down feeds separated by hairlines: `<Feed label="Timeline" more={…} bind:cursor>` holds `<Post value who sub when avatar href images above below>`, sharing the roving keyboard cursor (`cursor.svelte.ts`) with `List` |
| `Page` | One thing, opened: `<Page title meta back backLabel facts={[['Budget', '$500']]}>` with a `lede` snippet and the body as children |
| `Head` | The strip across the top of a pane: `<Head back backLabel title meta about>` with `start`, `end` and `under` snippets. Back in words (`backLabel`, defaulting to `"Back"`) or the menu button, a title with its line under it, buttons at the end, then an optional full-width row such as a search box. A pane has a Head or a Page title, never both |
| `Bar`, `Reply` | What you do next, under a `Thread` or a `Page`. `<Bar>` holds Buttons, the main one first and the rest in its `end` snippet, or a `<Reply bind:value chips sending onsend label>` with a `tools` snippet |
| `Panes` | Layout only: `<Panes open={id !== undefined} class="[--panes-side:13.5rem]">` with a `side` snippet for the list and the open thing as children. Side by side when the panes are wide (`>= 48rem`), one at a time when narrow. `resize={{ label: 'Notes list width', autoSaveId: 'notes-list' }}` makes the line between them a `ResizableHandle` and the side a share of the width: 28% unless `defaultSize` says otherwise, between 15% and 45% and clamped between `--panes-side-min` (`16rem`) and `--panes-side-max` (`28rem`) |
| `ResizablePaneGroup`, `ResizablePane`, `ResizableHandle` | shadcn-svelte's Resizable, on PaneForge: `<ResizablePaneGroup direction="horizontal" autoSaveId="name">` holding `<ResizablePane defaultSize={60} minSize={30}>`s with a `<ResizableHandle aria-label="Preview width" />` between each pair. Sizes are percentages of the group. Drag the handle, or focus it and use the arrows, Home and End; `keyboardResizeBy` sets the step and `withHandle` draws a grip. `autoSaveId` keeps the split on this device, filed under the panes' sizes, so they must be fixed numbers. A pane is clipped, so what scrolls is a child of it. PaneForge only lays panes side by side or stacked: a screen that shows one at a time on a phone, as `Panes` does, hides the handle and one pane in its own CSS |
| `Sidebar`, `SidebarButton` | The level above a screen: `<Sidebar label="Views and accounts">` with a `nav` snippet for what it holds (`variant="menu"` `List`s), an optional `foot` pinned under it, and whatever is beside it as children: a `Panes`, or an app's own layout. A column when the Sidebar is 64rem wide, `--sidebar-width` across (16rem); narrower, a modal sheet that `<SidebarButton />`, put in a `Head`'s `start`, slides over the window |
| `route` | Where a screen is, from the address's hash: `route.hash` (raw reactive hash), `route.params` (`URLSearchParams` after `?`), `route.segments` (decoded path segments, excluding `?query`), `route.path`, `route.under('t')` for the id in `#/t/<id>`, `route.href(...segments)` for a link (`route.href('t', id)`, `route.href('ideas', name, 'edit')`), `route.go(href)` and `route.replace(href)` (typed as `HashHref` and normalized so a missing `#` can never overwrite `location.pathname`). A press on a `#/` link changes the screen inside the press, so an iPhone raises the keyboard for a box that takes focus as it appears |
| `Command`, `useCommands`, `Shortcut` | Give a button and a keyboard shortcut the same action and availability. `<Shortcut keys="mod+k" />` displays a key without binding it. |
| `Palette` | Search destinations and available screen commands together. A leading `>` shows commands only. Give a destination `passages` to also find it by longer text, such as messages. Those matches come last, under `passageGroup`, each with an excerpt. `note` says what a search covers. |
| `createPicker` | Keep keyboard selection on a result while focus stays in the search field. |
| `keyboard.ts`, `keyboard.svelte.ts` | Centralized Vim-inspired keyboard layer stack (active overlay scope, then `transient` > `view` > `screen` > `collection`) with one flat key-string syntax (`'e'`, `'g n'`, `'⌘K'`, `'Esc'`) and built-in Vim scrolling (`d`, `u`, `g g`, `Shift+G`). `Dialog`, `Popover`, `Select` and mobile `Sidebar` activate overlay scopes; `Button`/`IconButton`/`Input` wire their `shortcut` prop directly; `Head`/`Page` wire `back` to `Esc`; `Reply` owns available chip digits (optionally after `r`) and `i`; `List` owns `x`/`Esc` ticking; `Feed` owns `j`/`k`/`Enter`; `offerUndo` owns `z`; `useKeyboard` registers headless screen shortcuts |
| `Avatar`, `Badge` | Small pieces. `<Avatar name={…} src={…} />` is a disc with a picture or a letter. `Badge` is a small filled label, and the pill in a row's corner |
| `ExpandableSection` | A heading that opens a framed section. Give it `title`, optional `detail` (each text or an inline snippet), a separate `end` snippet for an action and the body as children. `bind:open` is optional and defaults to false. |
| `State`, `Spinner`, `Disclosure` | Screen parts. `State` is loading, empty, warning or failed, as a line or a whole pane; `Disclosure` is a section that opens |
| `type-title`, `type-heading`, `type-body`, `type-meta` | The four kinds of text, in `controls.css`, with `group-label` as a fifth |
| `Toaster`, `undo.ts` | The toasts: `Toaster`, which an app mounts once, and `offerUndo`, the message a deletion shows with its Undo |
| `ConfirmDialog`, `confirm` | Asking first, only where there is no Undo, such as files deleted from disk: `ConfirmDialog`, which an app mounts once, and `await confirm({ title, description, confirm: 'Delete' })`, true once the focused confirm button is pressed |
| `Popover` | `Root` owns open state. `Trigger` defaults to a ghost Button. Its `child({ props })` snippet can supply a Row or IconButton. Put alignment, side and panel classes on `Content`. Content uses a portal unless a native mobile Sidebar contains it. |
| `Dialog` | Put `<Dialog.Trigger>Open</Dialog.Trigger>` inside `Root`. Bind `open` when the app needs the state. Name `Content` with a `Title` or `aria-label`. Pair a pinned `Header` with a scrolling `Body` for search and long forms. `Close` dismisses the dialog. |
| `Card` | An independent frame. Compose `Root`, `Header`, `Title`, `Description`, `Action`, `Content` and `Footer`. Use `size="sm"` on Root for compact spacing. Put a native heading inside Title when it belongs in the document outline. |
| `Section` | A titled group in the page flow. Use `title`, optional `description`, `action` and heading `level` (default 2). |
| `Field` | Compose `Field.Field` with `Label`, a control, `Description` and `Error`. Use `Content` for related text, `Title` for a non-label caption, `Group` for spacing, `Separator` for a divider, and `Set` with `Legend` for related controls. |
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
	import { Field, Input, SimpleSelect, State } from '@epicenter/ui';
</script>

<SimpleSelect label="Model" options={models} bind:value={model} />
<Field.Field data-invalid={!!errors.from}>
	<Field.Label for="from">From</Field.Label>
	<Input
		id="from"
		name="from"
		aria-invalid={!!errors.from}
		aria-describedby={errors.from ? 'from-error' : undefined}
	/>
	{#if errors.from}
		<Field.Error id="from-error">{errors.from}</Field.Error>
	{/if}
</Field.Field>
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
its hue, tint and primaries.

| Export | What it is |
| --- | --- |
| `@epicenter/ui` | Every part and helper, from `dist/index.js` with `dist/index.d.ts` |
| `@epicenter/ui/theme.css` | Shared layout, controls and generated palette |
| `@epicenter/ui/app.css` | Shared layout and controls with an app-supplied palette |

Use Nav for linked destinations. Filter one list with ToggleGroup. Give the
binding an initial value and each item a distinct nonempty string.

```svelte
<script lang="ts">
	import { ToggleGroup } from '@epicenter/ui';
	let view = $state('emails');
</script>

<ToggleGroup.Root type="single" aria-label="Show as" bind:value={view}>
	<ToggleGroup.Item value="emails">Emails</ToggleGroup.Item>
	<ToggleGroup.Item value="senders">Senders</ToggleGroup.Item>
</ToggleGroup.Root>
```

For a repeat press, use a function binding such as
`bind:value={() => view, selectView}`. The setter receives the selected
value again for both keyboard and pointer. Multiple selection binds a
string array and allows clearing every choice.

Nothing else is exported, so no app depends on a file's place inside the
package. Svelte, Tailwind, `svelte-sonner` and `mode-watcher` are peers:
the app owns the one copy that the parts and the app share (one toast
queue, one light-or-dark setting).

Set these properties on `:root` to generate a pair of light and dark palettes.

| Property | Range | Effect |
| --- | --- | --- |
| `--surface-softness` | 0 to 1, default 0 | Moves white toward light grey and near-black toward charcoal. Cards, secondary fills and borders follow their own ranges. |
| `--tint` | 0 to 1 | Sets the strength of the colour cast. Zero keeps the surfaces neutral. |
| `--hue` | 0 to 360 | Sets the direction of the cast when tint is above zero. |

The app sets `--primary` and `--primary-foreground` in light and dark. It may set a
second accent (`--second`, the ink unless supplied). Page colours come
from the shared formulas. A screen says what a thing is, a `Row`, a
`State`, a `type-title`, and adds layout only: width, margins, gaps,
position. Choose the variant and keep the default size. Keep the implementation in the kit.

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
Whispering imports `@epicenter/ui/theme.css` and supplies its own navy surfaces. It uses `Palette` for commands,
`List` for navigation and recordings, and keeps the microphone, waveform
and floating pill in [Whispering](../../apps/whispering/README.md).

Pin the resulting tarball in the owner's home and try the affected UIs.
Run `bun run --cwd packages/ui release --check /path/to/home` to compare
the pin with a fresh build. Only `--publish /path/to/home` uploads the
package under the [release rules](../core/README.md#releases).

## Decisions

### Three layers

Keep the shadcn-svelte public API for components it provides. Customize
appearance with the shared theme. If an app needs a convenience wrapper,
give it a separate name and keep the upstream parts available.

Inherit browser and Bits UI behavior by default. Report bugs upstream.
Keep a local workaround only when a specific app flow needs it. Document
what breaks without it and when we can remove it.

1. **Mirror** the names, props, `data-slot` and composition of shadcn-svelte.
   Let native HTML or Bits UI handle interaction. For example,
   compose `RadioGroup.Root` and `RadioGroup.Item` so each screen can put its
   own text, paths or descriptions in the labels.
2. **Adapt** a default when the same choice recurs across screens. Keep the
   familiar parts and the ability to compose them. `Dialog.Trigger` and
   `Dialog.Close` render secondary buttons by default. A caller can change
   the variant or supply a different control through `child({ props })`.
   Document and test changes to behaviour, such as keeping a single-choice
   `ToggleGroup` selected on a repeat press.
3. **Own** a component when several callers would otherwise have to solve
   the same problem. `IconButton` uses one label for the accessible name and
   tooltip. `SimpleSelect` matches a value to its label, even for an empty
   string. Keep `Select` available for screens that arrange richer options.

Before adding a wrapper, name the responsibility it would take off the
caller's hands. If it only saves a few lines, keep the composition visible.
For example, pass `IconButton` through `Popover.Trigger`'s `child` snippet to
give an icon both a tooltip and a popover.

### Using the kit

- **Start with shadcn-svelte's appearance.** Use the Vega registry
  (huntabyte/shadcn-svelte at bca34ee599), with its style classes expanded
  as in Whispering at e9343dfeef. Prefer the registry unless it changes the
  Recordings reference. Keep stock utilities beside their markup. Shared
  pattern rules live in `controls.css`.

  Count only visible departures. Try stock variants, sizes and theme tokens
  first. Keep a departure only if users would notice the loss and it can be
  confined to the part that needs it.

  **Looks different from stock**

  - Single-choice ToggleGroup, grouped Tabs and Nav share a flat track.
    Match the selection corners to ordinary buttons and add the 4px
    padding to the outer radius. Raised actions keep their pill shape.
    Use 40px height and 8px on each side of the label. Wider padding takes
    24px from an adjacent search field for just two labels.
    The active segment takes its hue from `--primary-bright` with
    `--primary` as the fallback. Use 86% OKLCH lightness in light mode
    and 46% in dark mode. A pale list tint nearly disappears inside a
    small control. The fill marks the selection. Keep outlines for keyboard
    focus and forced colors, where the browser can remove the fill.
    Use the outline variant explicitly for joined borders.
  - Check shortcut hints and destructive labels on the tinted background
    they sit on. Plain muted and red text lose contrast on those fills.
  - Only irreversible confirmation uses solid red. A quiet final action
    understates permanent loss. White text needs a darker face in dark mode.
  - Select options have a 40px minimum so adjacent choices are easier to tap.
  - Ordinary buttons, fields, selections and the reply box share
    `--control-radius` (12px by default). Keep cards and dialogs independent.
    Reserve the raised pill for tactile actions like Add and Send. Only
    `raised` adds 4px of travel. Explicit `shape="pill"` stays flat.
  - Input, Textarea and closed Select triggers share a flat fill. Keep
    the border space for focus, errors and increased contrast. Small
    checkboxes keep a visible rim. Reserve depth for raised actions such
    as Stop & send, where the button moves when pressed.
  - Use `variant="inset"` on Input and Textarea together in a focused form.
    It changes spacing and type size while keeping the same corners.
  - Use Checkbox's circular `variant="completion"` for a task that moves when checked.
    Keep selection boxes square. A roomy List (`density="roomy"`) gives
    the row and its completion control a 48px target. Menu and table rows
    keep their compact measurements.
  - Tabs keep one panel per trigger. Choose the default filled treatment
    for a contained group or `Tabs.List variant="line"` above a document.
    A single-choice ToggleGroup changes one view, and Nav links go to URLs.
  - Select uses opaque `bg-popover`. Chromium at 2× left page text readable
    behind options even with the registry blur applied to the surface.
  - Badge's second, success and warning tones preserve colour cues in status
    labels where Badge has no equivalent. Other tones use stock variants.

  **Added on top of stock**

  Keep commands, shortcuts, focus during pending actions and
  keyboard ownership in the kit so screens share the same behaviour.

  - IconButton supplies the accessible name and tooltip.
  - Commands, shortcuts and pending state preserve keyboard access and focus.
  - `confirm()` returns a boolean and manages initial and returning focus.
  - Dialog pins its Header, scopes shortcuts and follows the phone keyboard.
  - SimpleSelect accepts options, including real empty-string choices. RadioGroup accepts labelled items.
  - Popover keeps inline mounting and viewport bounds.
  - Wider choice, list and resizer targets make pointer and touch use easier.
  - Toaster keeps Undo and avoids covering the composer or phone keyboard.
  - Avatar handles private image loading and name initials.
  - Sidebar manages responsive layout, safe areas and focus after navigation.
  - Disclosure keeps native toggle events and mounted content.
  - Forced colours and reduced motion respect system preferences.
  - With increased contrast, fields, Select and unchecked choices use foreground edges.
    Stock resting edges can fall below 3:1. Keep the existing check.

- **The kit owns its examples.** Build from public exports with `bun run gallery`. Add a live
  use of each new component under [gallery/examples](gallery/examples) and register new
  screens in [the guide](gallery/build.ts). Check behaviour in a real app too.

- **An app picks among a part’s options and never restyles its insides.** Apps own surrounding
  layout. If an option is missing, change the kit. Keep the guard against arbitrary variants
  targeting kit classes.

- **A screen has one import, `@epicenter/ui`, and each part is one file named for it.** Only
  CSS carries import side effects. Keep the public barrel tree-shakeable so screens that omit
  Toaster never load its storage dependency.

- **A screen is dense, quiet and truthful.** Show only reported activity and available
  actions. Keep the app's own verbs. Filling a draft differs from sending it. The server owns
  permission.

- **Check for drift in the home.** Compare each app against its existing baseline. Keep the
  count of app-owned substitutes for shared components from growing.

- **Use slate until an app specifies both hue and tint.** Set both to generate surfaces.
  Softness alone leaves the fallback in place. Use one softness value in both modes
  to keep the page and its layers together. A fixed lightness offset would turn light
  cards grey or push them past white. Override primary and focus colours independently.
  The sRGB and 6.3:1 text contrast tests cover the generated scale. Check app overrides,
  interaction states and control edges against their actual neighbours.

- **Use a second accent only for emphasis.** Reserve `--second` for counts, charts and badges.
  Keep controls independent of it and reserve status colours for status.

- **`.app-mark` is the app's sign beside its name.** Use a 24px black squircle with a white
  front disc and `--primary-bright` falling back to `--primary` behind it. Pair it with
  `app-name` in both themes.

- **Pages are open by default.** Use `Section` for a titled group in the page
  flow. Use `Card` for an independent group with its own frame and padding.
  Put the heading in `Card.Header` and the body in `Card.Content`.
  Reply keeps its flat muted fill on both surfaces. It groups an editor and
  tools inside a Bar that already draws a divider. A second inset repeats
  that line. Show the boundary on focus or when contrast settings need it.

- **Keep screens spacious and calm.** At a 16px root, ordinary and grouped rows start at
  40px. Radio labels, Select options and choice targets also get 40px. Only menu rows
  (including sidebar navigation) and dense table rows use a 36px minimum. Wrapped text,
  descriptions and larger content can grow. Keep this one system in the kit.
  Buttons, ordinary text fields, Select triggers and outlined groups keep 36px faces.
  Search and round inputs match the 40px groups. Use `size="lg"`
  on a Select trigger or SimpleSelect paired with Search to match its height.
  Align the radio with the first line even when a description follows. Align header
  icons by their button geometry.

- **Apps use the default button size.** Omit `size` in apps. Only a kit part whose stock
  counterpart uses a smaller size can opt into one. Use `outline` for a bordered action and
  `secondary` for a filled one.

- **Reserve lift for explicit actions.** A `raised` button moves 4px at rest, 6px on hover and
  0px when pressed or disabled. Keep the hit target fixed and the focus outline around the
  face and shadow. Scope lift to the explicit variant.

- **Buttons own pending feedback.** Keep focus, block repeat activation and replace the icon
  with the spinner. Paging actions, keyboard bindings and IconButton use the same pending
  state.

- **A tooltip never carries meaning.** Use words for ambiguous icons, consequences, cost and
  reasons for disabling. Keep a toggle’s label stable and expose `aria-pressed`. Hide
  redundant shortcut hints on touch and in buttons below 30rem. Keep essential keys visible.

- **Link each label to its control.** When upgrading from 0.8, replace
  `<Field label="…">` with `Field.Field` and `Field.Label`. Match `for` to
  the control’s `id`. Use `$props.id()` in repeated components. Reference
  visible hints and errors with `aria-describedby` and set `aria-invalid`
  on the control. Replace `layout="inline"` with `orientation="horizontal"`.
  Use `orientation="responsive"` inside `Field.Group` to stack at narrow widths.

- **A problem’s weight follows its place.** A ListLabel action starts muted and strengthens on
  focus or hover. Row actions keep normal weight. Warnings beside content use muted words and
  an amber dot. Failures use red. Use `pane` for an empty pane and a prominent result when
  failure replaces all content.

### Screens and navigation

- **Use links for destinations and ToggleGroup for a choice within a page.**
  Nav shares the soft selection fill with ToggleGroup so the current page
  stays visible without competing with primary actions. Derive Nav's
  current destination from the route, even when its link remembers a deeper page. Keep native
  link behaviour. A Nav link can supply a native `onclick` for a screen
  that moves focus after navigation. Check `isPlainClick(event)` before
  taking over so modified clicks still open other tabs or windows.
  A single choice stays selected on a repeat press so a
  filter never loses its value. Arrows move focus. Space or Enter chooses.
  Use Tabs for separate panels and ButtonGroup for related commands.
  Sharing the compound API keeps keyboard behavior in the kit and lets
  an app put counts or icons inside the item without an extra option API.

- **One `route` reads the hash for every app.** Apps own their paths. Read `route.segments`
  and `route.params` separately. Use `route.href(...segments)` to encode paths. Require a
  leading hash for `go` and `replace`.

- **Use a class for the app window.** Use `app-window` for a fixed full-height column with
  safe insets. Omit it for a document that scrolls.

- **Every pane's top strip is a Head, one look everywhere.** Keep it sticky and update the
  scroller’s top padding as its height changes. Use labelled Back or `start`, metadata below
  the title, actions in `end` and a full-width `under` row. `about` opens details from a text
  title.

- **Keep section names aligned.** ExpandableSection puts the arrow after the title and before
  any independent action. Use `level` for nested headings, a frame for batch actions and
  `framed={false}` for inline history. Use Head or ListLabel for static headings.

- **ExpandableSection mounts its body only while open.** Closing releases shortcuts. Keep
  persistent drafts and selections in the caller. Restore focus to the heading if its focused
  child vanishes and nothing else claimed focus. Tab visits headings. Arrows move within the
  table. The end action operates independently.

- **A Disclosure's summary hangs its padding outside the column.** Use Disclosure for inline
  details that stay mounted when closed. Leave room for its hover area and keep the body
  aligned with the column.

- **Sidebar owns navigation and Panes owns layout.** Measure each container. Sidebar becomes a
  column at 64rem, Panes shows both at 48rem. Only hide Back in the open pane when both show.
  A narrow drawer traps focus, absorbs backdrop taps and focuses the current item. Dismissal
  restores the trigger. Navigation focuses the adjacent list, including late rows, or the
  adjacent screen. Call `close` for button rows.

- **Only a resizable pair of panes gets a handle.** Use `resize` with a named handle,
  `autoSaveId` and an optional default percentage. Fixed panes use CSS. Hide the handle with
  the inactive pane at narrow widths.

- **Panes that resize are shadcn-svelte's Resizable, on PaneForge.** Keep percentage
  constraints stable so saved widths survive resizing. PaneForge owns keyboard resizing, drag
  and separator ARIA. Keep the grip 1px with 12px pointer and 24px touch targets. Scroll
  inside each pane.

- **Use SimpleSelect for label and value pairs.** It builds the same Select parts,
  including the field name and keyboard scope. It preserves an empty string as a
  real choice when an option matches, as in Whispering’s system microphone.
  Compose `Select.Root` when a trigger needs a different layout from the list or
  choices need groups. Pass `items` to Root for closed keyboard search and
  `Select.Value`. Give rich items a plain `label` for search.

- **Keep menus inside the native mobile Sidebar.** A body portal sits behind
  a native modal. Inside the sheet, Select and Popover render inline with
  fixed positioning. Other dialogs and menus share the Bits UI portal stack.
  Explicit menu portal targets and positioning still take precedence. Ignore
  a queued native close if the Sidebar has already reopened.

- **Compose Dialog, Popover and RadioGroup at the call site.** Keep the trigger,
  panel and choices next to their data. A project can show its own path without
  converting it to an options array. Scope shortcuts to mounted content so a
  closed overlay never takes the trigger's shortcuts.

- **Bits UI owns Dialog focus, dismissal and scroll locking.** The open
  `<dialog>` keeps the public element ref and form behavior. Calling
  `showModal()` would put it above portalled menus. Wait for a complete
  backdrop click so a drag into the form cannot dismiss it. Let local
  shortcuts handle Escape first.

- **Dialog buttons work with just a label.** `Trigger` and `Close` render a
  secondary Button by default. Use `variant` and `size` for styling, as in
  `<Dialog.Trigger variant="ghost" size="sm">Details</Dialog.Trigger>`.
  For a different control, supply `child({ props })` and spread `{...props}`
  onto that control. It owns its own styling. Use `<Dialog.Close>Cancel</Dialog.Close>`
  for dismissal. Let Save close the dialog after the form succeeds.

- **Prefer `Dialog.Trigger` for button launches.** Let Bits UI restore focus.
  A shortcut or row action can open a dialog independently of the last click,
  so guessing the opener from a global click listener can move focus to
  the wrong button. In Safari, focus can return to the page or a panel.
  Keep Popover and Select triggers even with controlled state.

- **Dialog fits the visible window.** Follow visual viewport height and offset
  at normal zoom. Pin `Header` above the scrolling `Body`. Below 190px of
  visible height, give a focused body field the header space. Keep search
  visible when the field is in the header. Restrict transitions to hover devices.

### Collections and conversations

- **A row has five places, and an app fills them without laying them out.** Keep `start` and
  `end` beside the stretched row button. Share the action column with ListLabel when any
  visible action exists. An empty snippet reserves nothing. Pass the supplied `tabindex` to
  the end action. Manage custom start controls the same way.

- **A control’s hit area stays inside its row.** Use the local `--row-height` for both
  checkboxes and end actions. Keep separators inside the row and omit the row button's
  transparent border so neither increases the measured height.

- **ListHeader shares the row’s leading and content columns.** Keep its tools outside List.
  Without a leading control use the row inset. Use the parent toolbar for full-width filters.

- **Let the list’s width determine detail placement.** Table rows put detail beside the title
  and stack it when the pane narrows. Only table accepts `narrow="wrap"` to keep short titles,
  corner and action on the first line and allow two lines of detail. Set `--list-title` for
  title width.

- **Use `variant="grouped"` for short queues you work through by section.** Use direct rows
  across ListLabel boundaries so keyboard and selection cross sections. The widest end action
  sizes its column. Reserve a minimum if it changes. Keep long paginated lists flat.

- **List owns selection and the app owns its meaning.** Bind `ticked` and replace the set on
  change. Keep ticks outside Tab order. Share the anchor between x, shift-click and
  `list.toggleTick(value, shift)`. Escape clears the set and anchor, otherwise falls through.
  Keep space for untickable rows. The app owns Select all and record changes such as Done.

- **Let Row format its timestamp.** Pass `when` last in the corner. A timestamp shows time
  today, weekday within a week and date otherwise. Explicit words pass through. Messages use
  clock time and posts use elapsed time.

- **Distinguish labels from actions.** Use a Badge for information, a Reply chip for a
  suggestion and ToggleGroup for a persistent choice.

- **Selection and focus are independent.** Mark `current` over the whole row, with a start bar
  in forced colours. Keep ticked and unread independent. Focus rings belong to the focused row
  or its own action. A search-driven list uses `current` to mark the cursor while focus stays
  in the input.

- **A collection decides where Tab lands.** Rows and linked posts share a roving cursor.
  Prefer a mounted cursor over the current item. Keep one primary Tab stop. Clicking or
  focusing a row sets the cursor. Arrow keys, Home and End skip disabled rows. Focus follows
  only within the list.

- **A list owns focus recovery only while a row has focus.** Keep pending rows focused. Prefer
  an app-supplied replacement cursor, then next eligible row, then previous. `onListReturn`
  restores the old row, a neighbour or fallback. `keepRowPosition` preserves scroll offset
  through refreshes. Both yield to new focus.

- **Removal away from the list preserves a gap.** Preserve toolbar focus. The next j or k
  follows the last known order to the nearest enabled survivor in that direction.

- **Ask the list for a destination before moving focus.** `rowAt` uses mounted order across
  headings and stops at the ends. Without a cursor next starts first and previous starts last.
  Read `rowAt('replacement', id)` before removal. It prefers next, then previous, returning
  undefined for a missing source or neighbour.

- **Bind lasting state and ask the part to perform a one-time operation.** Use `bind:ref` for
  native elements and `bind:this` for methods. `focusRow(value)` reports whether focus landed.
  Reply exposes `focusEditor()` and `focusPrimary()`.

- **Thread owns the reader's place.** Follow bubbles to the bottom and prose to its start
  until the reader scrolls away. Keep the current item stable when older history arrives.
  `reveal` scrolls only this thread. Use `fromTop` for introductions, `ifLast` for conditional
  following and `followLatest()` to resume.

- **Reply keeps progress in the primary button.** `pendingLabel` blocks repeat sends while
  retaining focus. Use `sendLabel={null}` for explicit actions only. Ignore held Enter across
  changes of action. Move focus out of a new prefilled reply after sending.

- **Reply uses only the numbers of present suggestions.** Digits 1–9 work outside editors. Use
  `digitPrefix="r "` to avoid conflicts. Append by default or handle `onpick` for
  alternatives. Both paths leave the caret at the end. Wrap chips and truncate long labels.
  Enter sends on desktop and inserts a line on phones. Modifier+Enter sends. The app handles
  any extra `sendShortcut`.

- Share toolbar insets between Head and Bar. Keep Bar above the safe bottom inset.
  Wrap prepared replies. A checked suggestion asks the reader to review it first.

### Keyboard and commands

- **Leave button focus to the browser.** A focused button owns Enter and Space,
  even while recording. Space belongs to a focused radio whether selected or not.
  A screen can move focus to the next place to work, such as a newly loaded
  list. Blurring every clicked button let a page shortcut act on a different
  item. The Reply form accepts programmatic focus so a tool can return to
  the composer without starting text entry or adding a Tab stop.

- **Mounted screens and shortcut registrations own the window listeners.** Keep
  scrolling available even without shortcuts. The last owner removes listeners.
  An overlay suspends the page behind it.

- **An open overlay owns its descendants' keyboard registrations by scope.** Dialog, Popover,
  Select and the narrow Sidebar activate stable scopes above older ones. Keep the trigger and
  adjacent screen outside. The top scope handles Escape first. Scroll the focused ancestor,
  then the largest visible non-sidebar scroller. Arm g only when scrolling is possible.

- **Shortcut ownership lasts while a registration is active.** Read live bindings at dispatch.
  Re-registering on busy changes would change priority.

- **CSS-hidden controls decline their shortcuts.** Check `isVisibleControl` before handling a
  local shortcut. Return false if hidden.

- **Escape follows the screen, even when Panes hides Back.** Mount Back at collection priority
  beneath selections, editors and overlays.

- **A two-key sequence remembers eligible registrations and command IDs.** Only matching
  original owners can complete it. Check live availability on the second key. Clear an
  invisible prefix after 1.2 seconds. With KeyboardGuide keep it until cancellation. Cancel on
  owner removal, Escape, pointer, blur, hash or overlay changes and Tab. Let Tab move focus.

- **List and Feed movement yields to screen commands.** Use the focused collection or the
  first visible content collection. Menu lists wait for focus.

- **First and last move the cursor in collections.** `g g` and `Shift+G` visit enabled items
  so Enter activates the visible destination. Read `defaultKeyboard.shortcuts()` before
  showing help. Only advertise available bindings in the active layer.

- **A command has one target.** Supply a stable unique id, label, optional shortcut and
  exactly one of `href` and `run`. Preserve native and modified clicks. A changed address
  changes identity. Only opt into `preselect` for safe first results.

- **The screen binds a command once.** Share command objects between `useCommands`, buttons
  and Palette. Omit inapplicable commands. Disabled commands reserve their keys. Only actions
  can be pending. Help and search omit blocked commands. Equivalent shortcuts must be unique.
  Use `shortcut` for a single visible control and the shared parser for hints.

- **The caller finds results. The picker tracks selection by ID.** Filter and rank in
  `results(query)`. Bind `picker.query` and `picker.cursor`, forward `picker.onkeydown` and
  show `picker.shown`. Honour `preselect` and require a fresh selection when the chosen ID
  disappears.

- **The screen chooses what its palette can do.** Use the screen’s live actions. Destinations
  provide id, title, href, searchText and optional when and passages. Show three matches
  before commands, up to 37 more after, then up to 40 found only through a passage. Keep commands and destinations distinct. Display native shortcuts
  verbatim with `commandCorner`.

- **A prompt asks for one missing value inside Palette.** Include a Prompt with unique ID,
  label, placeholder, empty message and `choices(query)`. Choices have stable IDs. Require an
  explicit pick for an empty query. Back or Escape restores search. If a prompt disappears,
  clear the cursor and return to search. Apps validate values.

- **Search must preserve the intended target.** Scope Palette to the view and record. Close on
  scope change. Include changing targets in IDs and resolve them again at activation. In `>`
  mode only links, prompts and safe opted-in actions can be preselected. Hover cannot arm
  Enter. Escape dismisses before the browser clears search.

### Removal and feedback

- **A deletion happens at once and offers Undo.** Delete at the source and move focus to a
  surviving target. Offer eight seconds to restore the same ID, content and position. Refuse
  name collisions. The newest visible Undo toast owns Z at view priority. Alt+T reaches the polite
  announcement. Dismissal releases the key.

- **Where there is no Undo, one dialog asks first.** Mount one ConfirmDialog. `confirm()`
  returns a boolean and throws without a host. Focus the named action so Enter confirms.
  Escape cancels. Bits UI handles Tab and focus return.

- **Reserve solid red for the irreversible confirmation.** Use outlined Cancel and a solid
  destructive face with white text at 4.5:1 or better. Ordinary destructive actions must never
  use `default` or `raised`.

- **Keep feedback clear of the reply box.** Mount one Toaster. Show one dismissible toast for
  four seconds unless Undo applies. Clear the safe area, keyboard and Bar. Keep recovery
  actions available after the toast disappears.

### Choices to avoid

- Stacked prompts steal focus from Palette search.
- Separate lists per layout would duplicate ticking, columns and keyboard movement.
- A compound API for every part invites layout drift where no caller rearranges the pieces.
- A fourth keyboard lane cannot express nested overlay ownership.
- Registration order cannot identify children of an overlay that mounted earlier.
- Extra keyboard and lane contexts duplicate the single scope and priority system.
- App selectors or a fixed parent depth miss independent scroll containers.
- Retry timers for Undo let a hidden toast keep a live shortcut.
- Per-app optimizer exclusions spread a packaging problem to every consumer.
- Decoration without a task competes with real status and actions.
- A pattern router duplicates the simple hash paths apps already own.
- Disabling a pending action drops keyboard focus.
- Separate feed code solely for appearance duplicates message layout. Feed owns different navigation.
- An extra frame around two panes adds no behaviour beyond layout.
- A third pane for places mixes navigation and layout and needs app-specific slots.
- A popover drawer leaks interaction to the page behind it.
- An icon rail hides the names of views and accounts.
- Sidebar folding, saved positions, sides and shortcuts add choices without a shared use.
- Left-edge swiping conflicts with iPhone Back.
- A tinted warning box beside content outweighs a failure.
- A single line for every failure buries an opened item's entire result.
- A wide Popover variant served only one screen.
- Indenting Disclosure content invites app-specific corrections to column alignment.
- A Window component would only carry a class.
- Icon-only Back resembles the phone menu.
- Desktop metadata beside titles makes header geometry inconsistent.
- Head size and level props had no common use across apps.
- Nesting an action in the row button creates invalid interactive markup.
- Allocating space only on actionable rows misaligns times and icons.
- Row and List layout props move column ownership into apps.
- Fixed app styling budgets are arbitrary. Compare each app to its baseline.
- List cannot infer Select all because unloaded records may count.
- Exporting timestamp formatting alone leaves markup and placement to each app.
- Exposing every stock subpart adds choices callers never use.
- App-defined type, colours and corners undermine shared hierarchy.
- Equating cursor and focus pulls readers out of an open item.
- A ring on first paint implies keyboard focus in several lists at once.
- A third brand accent has no distinct job.
- A per-app component registry would duplicate the maintained source.
- Theme variables alone cannot change interaction or behaviour.
- Exterior slot overrides cannot reliably distinguish the job of each button.
- Separate step and press values duplicate a single lift distance.
- A focus ring on a stationary target leaves uneven gaps as the face moves.
- An extra inner face would tie callers to the button's markup.
- A gradient app bar spends a strip of every screen on branding.
- Confirming reversible deletes trains reflex approval and offers no recovery.
- Per-screen dialogs duplicate markup and focus handling.
- Keeping confirmation open for an async callback duplicates app error handling.
- Initial focus on the dialog container makes Enter ineffective.
- CSS resize lacks a usable iOS grip and puts it in the corner.

## Third-party notices

Adapted from [shadcn-svelte](https://github.com/huntabyte/shadcn-svelte/tree/bca34ee599/docs/src/lib/registry), including its Vega theme.

MIT License

Copyright (c) 2023 Hunter Johnston <https://github.com/huntabyte>
Copyright (c) 2023 CokaKoala <https://github.com/adriangonz97>
Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
