import { query, runQuery } from 'wellcrafted/query';

import { app, queryClient } from '#lib/queries.ts';
import { recordings } from '#lib/recordings.ts';

/**
 * The model list is in the cache before the page is drawn. It sets the
 * height of the first section, so a link to a later one (`#microphone`)
 * lands there and is not pushed away as the list arrives: the list leaves
 * the cache five minutes after the last screen that showed it. A list
 * that cannot be read says so in its own section.
 */
export const load = async () => {
	if (!recordings.desktop) return;
	await runQuery(queryClient, query(app.models.list));
};
