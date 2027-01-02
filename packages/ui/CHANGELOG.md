# Changelog

Each version of `@epicenter/ui` on npm, newest first. A version that makes an
app change something to keep working raises the middle number; those changes
are listed first, under **Changes you must make**. Each version is tagged
`@epicenter/ui@<version>` at the commit it was packed from.

## 0.14.0 (2027-01-02)

**Changes you must make**

- `Button`, `IconButton` and `CommandTrigger` now bind their command's shortcut
  while visible. If the screen already binds it, pass `bound` to the control
  or remove the screen binding. Rows still only show hints.

**Added**

- `Reply` accepts a runnable `primary` command instead of `onsend`. Use
  `primary={null}` to omit submission and `exclusive` to pause shortcuts
  outside the composer.
- `useCommands` and `useKeyboard` accept `control: () => element` to skip
  bindings when the control is hidden.

## 0.13.0 (2027-01-02)

**Changes you must make**

- The package no longer exports `route` or intercepts hash links. Read the URL
  and navigate with your app's router. Use `setCommandLinkHandler(follow)` in
  your layout for command navigation, or let the browser follow command URLs.
  Pass `follow` explicitly when calling `runCommand` outside components.
- Close a bound palette on external navigation in the app if needed. Cancel
  pending key sequences with `defaultKeyboard.cancelChord()` on navigation.
- `Panes`, `Page`, `Head`, `Thread` and `Bar` no longer start window keyboard
  listeners just by mounting. Register shortcuts with `useCommands` or
  `useKeyboard`. Bindings and open overlays own their listeners.

Custom palettes can call `getCommandLinkHandler()` during component setup
and pass the result to `runCommand` to follow the host's navigation policy.

## 0.12.0 (2027-01-01)

**Changes you must make**

Use lowercase path segments starting with a letter and containing only letters, digits and dashes in cross-screen command links. `isAppHref` now accepts root and nested mounts such as `/#/today` and `/agents/pi/#/c/123` rather than assuming the `/apps/` prefix.

## 0.11.0 (2027-01-01)

**Changes you must make**

- Pass a command to `DropdownMenu.Item` instead of children and `onSelect`:
  `<DropdownMenu.Item command={{ label: 'Archive', run: archive }} />`.
  The menu closes on selection. Keep styling such as `variant="destructive"`
  on the item, not the command.
- Pass a command to `InputGroup.Button` instead of children and `onclick`.
  Move `disabled` into the command. Icon sizes still take an icon child.
  For form submission, use a native `<button type="submit">`.

## 0.10.0 (2026-12-31)

**Changes you must make**

- Pass a `command` to Button and IconButton instead of separate props and
  children. Give it a label and either `href` or `run`. For a form submit,
  use a native button with `class={buttonStyles()}`.
- Register shortcuts with `useCommands(() => [command])` on the active screen.
  Rendering the same command in several places never binds its key twice.
- Give each Row an identified command instead of a value and children.
  List handles arrow keys locally. Pass a `createRovingFocus()` handle to
  move focus from outside. Keep selection and checked rows in the app.
- Pass Palette labeled groups of identified commands. Change the ID when
  an operation would affect a different target. Palette filters labels and
  waits for explicit selection. Move prompts and document search out of the
  command list. For custom results use `createPicker()` directly.

**Also new**

- Explore the [public gallery](https://epicenter.so/ui/) and copy working Svelte examples.
- Add DropdownMenu, InputGroup, Label, Progress, Separator, Table and Tooltip.
  IconButton and Field.Label now use the shared Tooltip and Label components.

## 0.9.0 (2026-12-24)

### Changes you must make

- Replace `<Field label="Name">` with `<Field.Field>` and a
  `<Field.Label for="name">` paired with `<Input id="name" />`. Controls
  now keep the IDs and accessibility attributes you pass. Link hints and
  errors using `aria-describedby` and set `aria-invalid` on the control.
  Replace `layout="inline"` with `orientation="horizontal"`.
- Replace `.ui-card` with `Card.Root`. Put body content in `Card.Content`
  for horizontal padding.

### Added

- Compose Card and Field with the shadcn-svelte parts. Section groups
  content directly on a page. The Accounts gallery shows all three.

## 0.8.2 (2026-12-22)

### Added

- `Palette` finds a destination by its optional `passages`, such as the
  messages in a chat, and shows an excerpt centered around the longest
  matching word. `passageGroup` names those results and `note` says what a
  search covers.
- `activeElement` and `documentVisible` reactive helpers built on Svelte 5's
  `createSubscriber`.

### Changed

- `Reply` shows `Enter` on the desktop send button (keeping `Cmd/Ctrl+Enter`
  as fallback), tracks browser focus via `createSubscriber`, and keeps bare
  `Enter` a no-op when an alternate action is active.
- `KeyboardGuide` and `route` now use `createSubscriber`, and `ConfirmDialog`
  latches its question while confirming.

### Fixed

- Defer `activeElement` focus notifications via microtask so focus transitions
  settle cleanly before subscribers read.

## 0.8.1 (2026-12-22)

### Changed

- Controls now share a `12px` radius while keeping raised actions and circular
  completion checkboxes round.
- `Panes` with `resize` now starts at `28%` (`minSize: 15`, `maxSize: 45`) and
  clamps its resizable side between `--panes-side-min` (`16rem`) and
  `--panes-side-max` (`28rem`) so lists stay compact on wide monitors.
- `Message` now supports `reply` (quoted message inside the bubble), `reactions`
  (emoji pills beneath the bubble), and built-in rich bubble typography for
  links, lists, blockquotes, inline code, and `<pre>` blocks.

## 0.8.0 (2026-12-20)

### Changes you must make

- Replace Checkbox `label` and `description` with an enclosing Field's
  `label` and `hint`. Use `layout="inline"` for a side-by-side choice.
- Rename `Tag` to `Badge` in imports and markup.

- Rename the one-tag `Select` to `SimpleSelect` with the same options and binding.
  For custom rows use `Select.Root`, `Select.Trigger`, `Select.Value`,
  `Select.Content` and `Select.Item`. The mobile Sidebar now ignores a queued
  close after an immediate reopen.
- Move `Dialog` bindings and shortcuts to `Dialog.Root`. Wrap the panel in
  `Dialog.Content` and use `Dialog.Title` or an accessible label. Replace the
  top snippet with `Dialog.Header` followed by `Dialog.Body`.
- Replace the single Popover tag with `Popover.Root`, `Popover.Trigger` and
  `Popover.Content`. Move custom button snippets to the trigger's `child`
  snippet. For inline panels outside a modal set `portalProps={{ disabled: true }}` on Content.
- Replace `RadioGroup` options with labelled `RadioGroup.Item` elements inside
  `RadioGroup.Root`. Bind the selected value on Root.

- Migrate existing Button calls before upgrading. Give bare buttons and
  explicit `default` buttons `variant="outline"` for the bordered look or
  `variant="secondary"` for a solid supporting fill.
  Then omit `primary` for the new flat main action. Rename `plain` to
  `ghost` and `danger` to `destructive`. Keep `raised` for tactile actions.
  Check props supplied by spreads and expressions too.
- IconButton and Popover triggers still default to `ghost`. Replace explicit
  `primary` with `default` on these triggers. Use `secondary` for a filled Popover.
- Replace the options-based ToggleGroup (called SegmentedControl in
  interim builds) with `ToggleGroup.Root type="single"`, `aria-label`
  and `bind:value`. Render a `ToggleGroup.Item` per value and put the
  label and any count inside. The default single selection is inset and
  stays selected when pressed again. Use Nav for destinations.
  Change List variant `nav` to `menu`.
- Replace `product.css` or `quiet.css` with `@epicenter/ui/theme.css` once.
  Use `--row-height` (40px) and `--row-inset` for rows instead of
  `--control-height` and `--control-inset`. Default buttons and ordinary inputs stay
  2.25rem. Search and round inputs are 2.5rem. Use `--toolbar-padding` for headers and `--row-padding` for bars.
  Remove `--button-padding`, `--bar-padding-y` and `--control-radius`.
- The theme does not supply the navy dark colours. An app that wants
  them states its own `.dark` values, as Whispering and the home browser do.
- A List draws its keyboard ring only on the row that has focus. A list driven
  from a search box through `bind:cursor` marks that row with `current`, as
  Palette does.

### Changed

- Nav links accept `onclick`. Use `isPlainClick` to leave modified clicks
  to the browser.

- Clicking a button leaves focus to the browser. While it has focus, Enter
  and Space activate the button even during recording. Focused radio buttons
  keep Space even when already selected. Move focus explicitly when the
  next key should act on another control.

- `Dialog.Trigger` and `Dialog.Close` now look like secondary buttons by
  default. Set `variant` and `size` directly or keep supplying a custom `child`.
  The default button has `type="button"` inside forms.

- Dialog uses Bits UI for modal behavior and keeps its existing components
  and element ref. Menus can portal above the panel. Dialog follows a focused
  field when the phone rotates. Dialog and ConfirmDialog rely on Bits UI
  for focus return. In Safari, focus can return to the page or a panel.

- Ordinary and grouped rows and choice targets start at 40px. Menu and
  table rows start at 36px. Use `density="roomy"` for 48px list rows
  and `Checkbox variant="completion"` for round completion controls.

- Search, grouped tabs and single-choice switches use 40px controls.
  Use `Tabs.List variant="line"` for document tabs. Grouped selections
  use the app accent. Tune paired page surfaces with `--surface-softness`.

- Text fields have a fill and a thin top inset. Use `variant="inset"`
  for round Input and Textarea corners. Shortcut hints and destructive
  buttons use stronger text on tinted surfaces.

- Keep lift local to `Button variant="raised"`. Remove the internal `.key`
  and `.raised` classes and the unused `--control-weight` variable.

- Add Tabs for associated panels and ButtonGroup for related actions.

- Adopt Vega Textarea, Select, Switch, RadioGroup and Popover styling.
  Keep default sizes in apps.
- Badge takes stock variants and defaults to primary. Avatar initials are
  neutral. Shortcut uses Kbd and accepts a preformatted label. Toaster uses
  neutral Sonner surfaces. Disclosure keeps native details with Collapsible slots.
- Sidebar uses stock surfaces, a 16rem column, an 18rem mobile sheet and
  a small panel trigger. ResizableHandle keeps its larger drag target.
  ListLabel actions dim until hover or focus. Row actions are unchanged.
- Remove the old field and sidebar metrics, well colours and internal
  styling hooks. Use part options in place of descendant selectors.

- Select, SimpleSelect and Popover open inside the nearest Dialog or mobile
  Sidebar by default. Explicit portal targets and positioning still work.

### Added

- `ResizablePaneGroup`, `ResizablePane` and `ResizableHandle`:
  shadcn-svelte's Resizable, on PaneForge. Sizes are percentages.
- `Panes` accepts `resize={{ label, autoSaveId, defaultSize? }}` to make the
  line between its panes a `ResizableHandle`.
- Palette accepts `commandCorner` to show the shortcut of a command a
  native app owns.

### Shared controls

- Button supports the six Vega variants and stock sizes plus raised. IconButton
  maps xs, sm, default and lg to icon sizes. Whispering and Core use outline
  where the previous shared style gave an action an edge. Apps omit size
  and use 36px buttons. Smaller sizes are reserved for shared parts that
  use them internally in stock shadcn-svelte.
- Input and Checkbox adopt Vega classes. Input also supports file binding.
  Spinner already matches the Lucide registry implementation.
- The default palette uses Whispering slate. Set hue and tint together for
  generated surfaces. The shared radius starts at 10px with 8px medium corners.
- Dialog uses a centered Vega surface with a pinned optional header and
  scrollable body. Its slot is now dialog-content. Confirmation slots use
  the alert-dialog prefix.
- Table lists own sticky headings, muted counts, full hairlines and square
  rows. Keep `narrow="wrap"` to retain short columns beside two lines of
  detail, as in Whispering. The default still stacks narrow rows.
- ConfirmDialog pairs an outlined Cancel with a solid token-derived red
  confirmation. Ordinary destructive buttons stay pale.
- Choose kit options for a part’s appearance. An app source check rejects
  Tailwind arbitrary variants that reach into kit classes.

### Interaction fixes

- Reply leaves room above Send so the last line remains clickable.
- Switch thumbs stop sliding when reduced motion is requested.

## 0.7.0 (2026-12-11)

0.7.0 supersedes 0.6.0 before publication to npm. The changes below include
the upgrade steps from 0.5.0.

**Changes you must make**

- **`Stream` and `Entry` split into `Thread`/`Message` and `Feed`/`Post`.**
  - Replace `<Stream look="bubbles" …>` with `<Thread …>`, and its `<Entry>`
    children with `<Message variant="received | sent | prose">` (default
    `'received'`, replacing the overlapping `mine` and `wide` booleans).
  - Replace `<Stream look="posts" …>` with `<Feed …>`, and its `<Entry>`
    children with `<Post …>`.
- **`List` replaces `compact` and `detail` with `variant`.**
  - Replace `compact` with `variant="nav"`.
  - Replace `detail="beside"` with `variant="table"` (still accepts `narrow="under" | "wrap"`).
  - Drop redundant `detail="under"` (the `'default'` variant).
- **`Row` renames `open` to `current`.**
  - Replace `<Row open={…}>` with `<Row current={…}>` (matches `aria-current`).
- Remove `bind:tickKey` and calls to `List.tickKey`. Binding `ticked` enables
  the list's own `x` and `Escape` handlers.

**Added**

- `Page` accepts `backLabel` (default `'Back'`), matching `Head`.
- Control surface tokens in `app.css` (`--control-height`, `--control-radius`,
  `--control-weight`, `--control-border`, `--key-step`, `--selected`) with
  Tactile Home defaults unchanged.
- `@epicenter/ui/quiet.css`: optional quiet product surface (`32px` controls,
  `6px`/`8px` corners, `500` weight, hairline-outlined buttons and inputs,
  neutral selection, deep `0.129` dark scale).
- `Dialog`: native modal `<dialog>` block with backdrop click, focus trapping,
  pinned `top` snippet, `[autofocus]` support, and overlay-scoped `Escape` and
  `shortcuts`.
- `ConfirmDialog` and `confirm()`: mount the dialog once, then
  `await confirm({ title, description, confirm: 'Delete' })` answers true or
  false. Its confirm button has focus. Only for an action with no Undo.
- `Row`'s `end`: the one action a row may hold, beside its button rather
  than inside it, such as Copy. The snippet is handed `{ tabindex }` to
  spread on the action, so the list stays one Tab stop. It shares a column
  with a `ListLabel`'s action, so every icon in a list lines up; a bare
  `IconButton` there is 32 across with 40 to press.
- `List`'s `narrow="wrap"`, with `variant="table"`: in a narrow pane the
  title's column stays beside the detail, which takes two lines.
- Centralized keyboard layer stack (`useKeyboard`, `digitBindings`,
  `isTypingTarget`, `isSelectTarget`) with built-in Vim page scrolling
  (`d`, `u`, `g g`, `Shift+G`) and `Z` wired 1:1 to `offerUndo`.
- `route` additions: variadic `route.href(...segments)`, `route.params`,
  `route.hash`, `route.segments`, `route.replace`, and `HashHref` typing.
- `Head.backLabel`, `Panes.class`, `Sidebar.columnFrom` (default `64` rem),
  and `Select` `disabled` / `onOpenChange` props.

**Changed**

- `List` and `Feed` share one internal roving-cursor helper (`cursor.svelte.ts`).
- `List` handles `x` and `Escape` solely through `useKeyboard` (`screen` lane) so
  higher-lane view `Escape` (such as closing an open email) takes precedence even
  when focus is inside a ticked list.
- `Feed` handles all post stepping (`j`/`k`/`ArrowDown`/`ArrowUp`/`Home`/`End`/`Enter`)
  through one `useKeyboard` registration.
- `Toaster` defaults to `position="bottom-center"` with safe-area bottom
  offset.
- `.sidebar` now sets `flex: 1; width: 100%` so it fills flex containers.
- A `ListLabel`'s action sits in the list's end column. It ends 4 from the
  edge, as before.

**Fixed**

- Importing controls leaves button focus and scroll keys alone. Mounted
  Home screens keep pointer blur and Vim scrolling even without shortcuts.
- `Select` marks the selected option so its fill matches the current row.
- Quiet inputs and reply boxes keep a 1px edge. Quiet primary buttons use
  both primary colours and respond to hover and press. Small corners stay
  rounded, disabled buttons lose their outline, and ticked rows stay neutral.
- Quiet buttons, rows and toggle groups stay level on press. Inputs and
  selects use 14px text. Quiet dialogs size to their contents in WebKit.

## 0.5.1 (2026-12-11)

**Added**

- `Reply.sendShortcut`: shows an additional caller-handled shortcut, such
  as Space for recording, while keeping modifier+Enter available.
- `Head`: the strip across the top of a pane. Back in words or a `start`
  snippet, a title (words, or a snippet for an app's mark and name), `meta`
  under it, `about` for a panel the title opens, `end` for buttons and
  `under` for a full-width second row. It sticks, draws a line under
  itself, and keeps rows reached by the arrow keys clear of it.
- `State kind="warning"`: a muted line with an amber line down its start,
  announced politely.
- `app-window` in `controls.css`: the full-height column an app that fills
  the screen puts on its outermost element. The page behind it stops
  scrolling.

**Changed**

- A raised button's focus ring follows its face and lower shadow with an
  even gap when resting, hovered or pressed. Its click target stays still.
- A `Page`'s Back now shows everywhere except the open pane while `Panes`
  shows both; before, it showed only inside a narrow `Panes`.
- A pending `Button` or `IconButton` is `aria-disabled` and ignores presses
  instead of being `disabled`, so it keeps keyboard focus. A pending
  `IconButton` shows only the spinner, whatever it held.
- `Popover`'s panel is `min(24rem, 100vw - 1rem)` wide (it was 18rem), no
  taller than the screen's room, and scrolls; holding only a `List`, it
  hugs it with 4 of padding.
- In a conversation, anything between messages that is not an `Entry` keeps
  8 above and below.
- `Disclosure`'s arrow and body line up with the text around it; the body
  stacks its children 4 apart.
- Every placeholder is muted, a plain `<textarea>`'s included.
- Every `<kbd>` hides where the device cannot hover.

## 0.5.0 (2026-12-09)

**Changes you must make**

- The three themes are gone: `themes/plain.css`, `themes/paper.css` and
  `themes/coloured.css`. An app's stylesheet imports
  `@epicenter/ui/theme.css` and sets `--hue` (0 to 360), `--tint` (0 to 1),
  `--primary` and `--primary-foreground`; the package derives every surface
  colour from them in light and dark.
- `Filters`, the chips above a list, is gone.

**Added**

- `Sidebar` and `SidebarButton`, the level above a screen: a column when the
  window is wide, a modal sheet behind a menu button when it is narrow.

**Changed**

- The package ships built JavaScript, Svelte components and type
  declarations in `dist/`. A Vite app works with its default settings: no
  `optimizeDeps.exclude`, and no `allowImportingTsExtensions` for
  `svelte-check`.
- A pick in the Sidebar's sheet puts focus on the list beside it; a tap on the
  dark part gives focus back to the menu button; a panel opened inside the
  sheet is not clipped by it.

## 0.4.0 (2026-12-09)

The first release of Epicenter's shared parts under this name: the controls,
the List, Stream, Page and Bar blocks, and three themes, for Svelte 5 and
Tailwind 4. Versions 0.1.0 and 0.3.0 were an earlier, unrelated package,
since removed from npm.
