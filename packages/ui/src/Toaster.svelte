<script lang="ts">
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import InfoIcon from '@lucide/svelte/icons/info';
	import Loader2Icon from '@lucide/svelte/icons/loader-2';
	import OctagonXIcon from '@lucide/svelte/icons/octagon-x';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { mode } from 'mode-watcher';
	import {
		toast,
		Toaster as Sonner,
		type ToasterProps as SonnerProps,
	} from 'svelte-sonner';

	let top = $state<number>();
	const defaultOffset = $derived({
		top: `max(calc(env(safe-area-inset-top) + 12px), ${top ?? 0}px)`,
		bottom: 'calc(var(--safe-bottom, env(safe-area-inset-bottom)) + 16px)',
	});

	// A send can navigate to another conversation while its confirmation is visible.
	const active = $derived(toast.getActiveToasts().length > 0);
	$effect(() => {
		if (!active) return;
		const viewport = window.visualViewport;
		const root = document.documentElement;
		function visible(selector: string) {
			return Array.from(
				document.querySelectorAll<HTMLElement>(selector),
			).filter((node) => {
				const rect = node.getBoundingClientRect();
				return (
					rect.height &&
					rect.right > 0 &&
					rect.left < innerWidth &&
					rect.bottom > 0 &&
					rect.top < innerHeight
				);
			});
		}
		function place() {
			const keyboard =
				viewport && viewport.scale === 1 && innerHeight - viewport.height > 100;
			const controls = visible('[data-slot="reply"], [data-slot="bar"]');
			const front = document.querySelector<HTMLElement>(
				'[data-sonner-toast][data-front="true"]',
			);
			const bounds = front?.getBoundingClientRect();
			const heads = visible('[data-slot="head"]').filter((head) => {
				const rect = head.getBoundingClientRect();
				return (
					!bounds || (rect.left < bounds.right && rect.right > bounds.left)
				);
			});
			top =
				keyboard || controls.length
					? Math.max(
							viewport?.offsetTop ?? 0,
							...heads.map((head) => head.getBoundingClientRect().bottom),
						) + 16
					: undefined;

			// Leave the first link in a scrolled conversation reachable, even for a wrapping toast.
			if (top && front)
				root.style.setProperty(
					'--thread-notice',
					`${front.offsetHeight + 24}px`,
				);
			else root.style.removeProperty('--thread-notice');
		}
		const sizes = new ResizeObserver(place);
		function watch() {
			sizes.disconnect();
			for (const node of document.querySelectorAll(
				'[data-slot="head"], [data-slot="bar"], [data-sonner-toast]',
			)) {
				sizes.observe(node);
			}
			place();
		}
		watch();
		const observer = new MutationObserver(watch);
		observer.observe(document.body, { childList: true, subtree: true });
		viewport?.addEventListener('resize', place);
		viewport?.addEventListener('scroll', place);
		return () => {
			observer.disconnect();
			sizes.disconnect();
			root.style.removeProperty('--thread-notice');
			viewport?.removeEventListener('resize', place);
			viewport?.removeEventListener('scroll', place);
		};
	});

	let props: SonnerProps = $props();
</script>

<Sonner
	visibleToasts={1}
	closeButton
	duration={4000}
	theme={mode.current}
	position={top === undefined ? 'bottom-center' : 'top-center'}
	offset={defaultOffset}
	mobileOffset={defaultOffset}
	class="toaster group"
	style="--normal-bg: var(--color-popover); --normal-text: var(--color-popover-foreground); --normal-border: var(--color-border);"
	toastOptions={{ classes: { toast: 'rounded-2xl' } }}
	{...props}
>
	{#snippet loadingIcon()}
		<Loader2Icon class="size-4 animate-spin" />
	{/snippet}
	{#snippet successIcon()}
		<CircleCheckIcon class="size-4" />
	{/snippet}
	{#snippet errorIcon()}
		<OctagonXIcon class="size-4" />
	{/snippet}
	{#snippet infoIcon()}
		<InfoIcon class="size-4" />
	{/snippet}
	{#snippet warningIcon()}
		<TriangleAlertIcon class="size-4" />
	{/snippet}
</Sonner>

<style>
	:global([data-slot='thread']) {
		margin-block-start: var(--thread-notice, 0px);
	}
	:global([data-sonner-toast] [data-content]) {
		max-height: 20dvh;
		overflow: auto;
	}
</style>
