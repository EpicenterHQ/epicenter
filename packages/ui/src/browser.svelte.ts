import { createSubscriber } from 'svelte/reactivity';

const subscribeFocus = createSubscriber((update) => {
	if (typeof document === 'undefined') return;
	let alive = true;
	let queued = false;
	// Defer via microtask so synchronous focusout/focusin during DOM teardown never mutates Svelte state mid-render.
	const onFocus = () => {
		if (queued) return;
		queued = true;
		queueMicrotask(() => {
			queued = false;
			if (alive) update();
		});
	};
	document.addEventListener('focusin', onFocus, true);
	document.addEventListener('focusout', onFocus, true);
	return () => {
		alive = false;
		document.removeEventListener('focusin', onFocus, true);
		document.removeEventListener('focusout', onFocus, true);
	};
});

/** Reactive `document.activeElement`, subscribed lazily via `focusin`/`focusout`. */
export const activeElement = {
	get current(): Element | null {
		subscribeFocus();
		return typeof document === 'undefined' ? null : document.activeElement;
	},
};

const subscribeVisibility = createSubscriber((update) => {
	if (typeof document === 'undefined') return;
	document.addEventListener('visibilitychange', update);
	return () => document.removeEventListener('visibilitychange', update);
});

/** Reactive `document.visibilityState !== 'hidden'`, subscribed lazily via `visibilitychange`. */
export const documentVisible = {
	get current(): boolean {
		subscribeVisibility();
		return typeof document === 'undefined'
			? true
			: document.visibilityState !== 'hidden';
	},
};
