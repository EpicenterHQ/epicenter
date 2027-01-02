<script lang="ts">
	import { getContext, type Snippet } from 'svelte';

	import { buttonStyles } from './button-styles.js';
	import type { IdentifiedCommand } from './commands.js';
	import CommandTrigger from './CommandTrigger.svelte';
	import {
		type ListContext,
		listContextKey,
		rowContent,
	} from './list-context.js';
	import Shortcut from './Shortcut.svelte';
	import { cn } from './utils.js';
	import { brief, moment } from './when.js';

	let {
		command,
		lang,
		start,
		detail,
		corner,
		end,
		when,
		current,
		unread,
		done,
	}: {
		command: IdentifiedCommand;
		/** Language of the title when it differs from the surrounding UI. */
		lang?: string;
		start?: Snippet<[{ tabindex: number | undefined }]>;
		detail?: Snippet | string;
		corner?: Snippet | string;
		end?: Snippet<[{ tabindex: number | undefined }]>;
		when?: number | string;
		current?: boolean;
		unread?: boolean;
		done?: boolean;
	} = $props();
	const list = getContext<ListContext | undefined>(listContextKey);
	const active = $derived(list?.focus.current === command.id);
	const tabindex = $derived(list ? (active ? 0 : -1) : undefined);
	const at = $derived(when == null ? undefined : moment(when));
</script>

<li
	class="row"
	data-slot="row"
	data-value={command.id}
	data-cursor={active ? '' : undefined}
	data-current={current ? '' : undefined}
	data-unread={unread ? '' : undefined}
	data-done={done ? '' : undefined}
>
	{#if start}<span class="row-start">{@render start({ tabindex })}</span>{/if}
	<CommandTrigger
		bound
		{command}
		{@attach list?.focus.item(command.id)}
		aria-current={current ? (command.href ? 'page' : 'true') : undefined}
		class={cn(
			buttonStyles({ variant: 'ghost' }),
			rowContent,
			'row-button row-press grid h-auto min-h-(--row-height) justify-start gap-x-(--control-gap) gap-y-0 border-0 text-left text-base font-normal whitespace-normal',
			(list?.variant === 'menu' || list?.variant === 'table') && 'text-sm',
			unread && 'font-semibold',
		)}
	>
		<span class="row-title" {lang}>{command.label}</span>
		{#if corner || when != null || command.shortcut}
			<span class="row-corner">
				{#if typeof corner === 'string'}{corner}{:else}{@render corner?.()}{/if}
				{#if at}<time class="row-when" datetime={at.toISOString()}>
						{brief(at)}
					</time>{:else if when}<span class="row-when">{when}</span>{/if}
				{#if command.shortcut}<Shortcut keys={command.shortcut} />{/if}
			</span>
		{/if}
		{#if detail}<span class="row-detail">
				{#if typeof detail === 'string'}{detail}{:else}{@render detail()}{/if}
			</span>{/if}
	</CommandTrigger>
	{#if end}<span class="list-end row-end">
			{@render end({ tabindex })}
		</span>{/if}
</li>
