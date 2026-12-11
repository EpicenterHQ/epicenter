<!--
	A panel that opens beside the button that opens it. `trigger` is what that button shows: a Button in
	`variant` (plain unless named), laid out by `class`. To open it from something else, such as an
	IconButton or a Row, pass `button` instead and spread the props it is given onto that element. Any
	other attribute, such as `aria-label`, `title` or `disabled`, goes on the button. `label` names the
	panel; `panelClass` lays it out; `inline` keeps it in place instead of at the end of the page, for a
	panel inside something that clips or scrolls.

	The panel is 24rem wide, or the screen less 8 either side, at most as tall as the room the screen leaves
	it, and scrolls inside when taller. When all it holds is one `List`, it is a menu: it hugs the list, as
	wide as its rows between 10rem and that cap, with 4 of padding. It reads its content rather than taking a
	prop, because one popover can step from a menu to a form, as Mail's view menu does.
-->
<script lang="ts">
	import { Popover } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import Button, { type ButtonVariant } from './Button.svelte';
	import { useKeyboard } from './keyboard.svelte.js';
	import { cn } from './utils.js';

	let {
		open = $bindable(false),
		onOpenChange,
		trigger,
		button,
		variant = 'plain',
		class: className,
		label,
		panelClass,
		side = 'bottom',
		align = 'start',
		inline = false,
		children,
		...restProps
	}: Omit<Popover.TriggerProps, 'children' | 'child' | 'class'> & {
		open?: boolean;
		onOpenChange?: (open: boolean) => void;
		/** What the button shows. */
		trigger?: Snippet;
		/** Your own element instead of a Button; spread `props` onto it. */
		button?: Snippet<[props: Record<string, unknown>]>;
		variant?: ButtonVariant;
		class?: string;
		/** The panel's accessible name. */
		label?: string;
		panelClass?: string;
		side?: 'top' | 'right' | 'bottom' | 'left';
		align?: 'start' | 'center' | 'end';
		inline?: boolean;
		children: Snippet;
	} = $props();

	useKeyboard({}, { lane: 'overlay', opaque: true, when: () => open });
</script>

<Popover.Root bind:open {onOpenChange}>
	<Popover.Trigger {...restProps}>
		{#snippet child({ props })}
			{#if button}
				{@render button(props)}
			{:else}
				<Button {...props} {variant} class={className}>{@render trigger?.()}</Button>
			{/if}
		{/snippet}
	</Popover.Trigger>
	<Popover.Portal disabled={inline}>
		<Popover.Content
			{side}
			{align}
			sideOffset={4}
			collisionPadding={8}
			aria-label={label}
			class={cn(
				'bg-popover text-popover-foreground data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 ring-foreground/10 z-50 flex w-[min(24rem,calc(100vw-1rem))] max-h-(--bits-popover-content-available-height) overflow-y-auto origin-(--bits-popover-content-transform-origin) flex-col gap-4 rounded-lg p-4 text-sm has-[>[data-slot=list]:only-child]:w-max has-[>[data-slot=list]:only-child]:min-w-40 has-[>[data-slot=list]:only-child]:max-w-[min(24rem,calc(100vw-1rem))] has-[>[data-slot=list]:only-child]:p-1 shadow-md ring-1 outline-hidden duration-100',
				panelClass,
			)}
		>
			{@render children()}
		</Popover.Content>
	</Popover.Portal>
</Popover.Root>
