import { createSubscriber } from 'svelte/reactivity';

const subscribeFocus = createSubscriber((update) => {
	if (typeof document === 'undefined') return;
	const onFocus = () => update();
	document.addEventListener('focusin', onFocus, true);
	document.addEventListener('focusout', onFocus, true);
	return () => {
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
