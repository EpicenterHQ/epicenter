/**
 * The model downloads under way, by model id: how far each is, from 0 to 1.
 * It is apart from any screen so Home's first run and Settings show the
 * same download, and leaving a screen does not lose sight of it. The
 * download itself runs in Rust and carries on whatever the page does.
 */
import { SvelteMap } from 'svelte/reactivity';
import { mutation, runMutation } from 'wellcrafted/query';

import { app, queryClient } from './queries.ts';

const shares = new SvelteMap<string, number>();

/** Undefined when this model isn't downloading. */
export function downloadShare(id: string) {
	return shares.get(id);
}

export async function startDownload(id: string) {
	shares.set(id, 0);
	try {
		return await runMutation(
			queryClient,
			mutation(app.models.download, {
				onProgress: (share) => shares.set(id, share),
			}),
			id,
		);
	} finally {
		shares.delete(id);
	}
}
