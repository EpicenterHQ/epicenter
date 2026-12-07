import { runQuery } from 'wellcrafted/query';
import { modelsQueries, queryClient } from '#lib/queries.ts';

/**
 * The model list is in the cache before the page is drawn. It sets the
 * height of the first section, so a link to a later one (`#microphone`)
 * lands there and is not pushed away as the list arrives: the list leaves
 * the cache five minutes after the last screen that showed it. A list
 * that cannot be read says so in its own section.
 */
export const load = async () => {
	await runQuery(queryClient, modelsQueries.list());
};
