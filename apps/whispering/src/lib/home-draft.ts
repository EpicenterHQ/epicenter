import type { HomeSnapshot } from './bindings.gen.ts';

export type Draft = { original: HomeSnapshot; text: string };

export function readDraft(store: Storage, home: string): Draft | undefined {
	const raw = store.getItem('dictionary-draft:' + home);
	if (!raw) return;
	const value = JSON.parse(raw);
	if (
		value?.original?.home !== home ||
		typeof value.original.revision !== 'string' ||
		typeof value.original.text !== 'string' ||
		typeof value.text !== 'string'
	)
		throw new Error('Unreadable dictionary draft');
	return value;
}

export function writeDraft(store: Storage, home: string, draft?: Draft) {
	const key = 'dictionary-draft:' + home;
	if (draft) store.setItem(key, JSON.stringify(draft));
	else store.removeItem(key);
}

// Refresh never rebases pending edits. A successful save advances the base
// for any words typed after the request started.
export function afterConfirmation(
	draft: Draft | undefined,
	current: HomeSnapshot,
	submitted?: HomeSnapshot,
): Draft | undefined {
	if (!draft || draft.original.home !== current.home) return draft;
	if (draft.text === current.text) return;
	if (
		submitted &&
		submitted.home === current.home &&
		submitted.text === current.text &&
		draft.original.revision === submitted.revision
	)
		return { original: current, text: draft.text };
	return draft;
}
