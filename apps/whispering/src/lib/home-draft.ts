export type Draft = { base: string | null; text: string | null };

export function parseDraft(raw: string, home?: string): Draft {
	const value = JSON.parse(raw);
	// Original pre-Records drafts already include the literal base.
	if (
		home &&
		value?.original?.home === home &&
		typeof value.original.text === 'string' &&
		typeof value.text === 'string'
	)
		return { base: value.original.text, text: value.text };
	if (
		(value?.base === null || typeof value?.base === 'string') &&
		(value.text === null || typeof value.text === 'string')
	)
		return { base: value.base, text: value.text };
	throw new Error('Unreadable preference draft');
}

// Edits typed during a save must use the value just confirmed as their new base.
export function afterSave(
	draft: Draft | undefined,
	next: string | null,
): Draft | undefined {
	if (!draft || draft.text === next) return;
	return { base: next, text: draft.text };
}
