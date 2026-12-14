import type { Catalog } from './model.js';

export type Link = {
	id: string;
	title: string;
	group:
		| 'Apps'
		| 'Action lists'
		| 'Actions'
		| 'Collections'
		| 'Files'
		| 'Records'
		| 'Views';
	description?: string;
	app?: string;
	icon?: string;
};

// The address is also the picker's stable identity. App, action and
// collection names are validated slugs. File paths and record IDs are not.
export function catalogLinks(home: Catalog): Link[] {
	const tiles = new Map(home.tiles.map((tile) => [tile.app, tile]));
	const links: Link[] = [
		{ id: '#/apps', title: 'Apps', group: 'Views' },
		{ id: '#/actions', title: 'Actions', group: 'Views' },
		{ id: '#/files', title: 'Files', group: 'Views' },
	];
	if (home.collections.length)
		links.push({ id: '#/data', title: 'Data', group: 'Views' });

	for (const app of home.apps) {
		const tile = tiles.get(app.name);
		const path = `#/actions/${app.name}`;
		links.push({
			id: tile ? `/apps/${app.name}/` : path,
			group: tile ? 'Apps' : 'Action lists',
			title: tile?.name ?? app.name,
			app: app.name,
			description: app.description,
			icon: tile?.icon,
		});
		for (const action of app.actions) {
			links.push({
				id: `${path}/${action.name}`,
				group: 'Actions',
				title: `${app.name}.${action.name}`,
				app: app.name,
				description: action.description,
			});
		}
	}
	for (const collection of home.collections) {
		links.push({
			id: `#/data/${collection.name}`,
			title: collection.name,
			group: 'Collections',
			description: collection.description,
		});
	}
	const order = ['Views', 'Apps', 'Action lists', 'Collections', 'Actions'];
	return links.sort(
		(a, b) =>
			order.indexOf(a.group) - order.indexOf(b.group) ||
			a.title.localeCompare(b.title),
	);
}

export function discover(
	links: readonly Link[],
	query: string,
): (Link & { related?: boolean })[] {
	const onlyActions = query.trimStart().startsWith('>');
	const term = query.trim().replace(/^>/, '').trim().toLowerCase();
	const words = term.split(/\s+/);
	// The app filter must never return another app whose name ends the same way.
	const scope = onlyActions
		? /^([a-z][a-z0-9-]*)\./.exec(term)?.[1]
		: undefined;
	const direct: Link[] = [];
	const related: (Link & { related: true })[] = [];
	for (const link of links) {
		const action = link.group === 'Actions';
		if (onlyActions && !action) continue;
		if (scope && scope !== link.app) continue;
		if (
			!term &&
			!onlyActions &&
			(action ||
				link.group === 'Views' ||
				link.group === 'Records' ||
				link.group === 'Files')
		)
			continue;
		const name = `${link.title} ${link.app ?? ''}`.toLowerCase();
		if (words.every((word) => name.includes(word))) {
			direct.push(link);
		} else if (term.length >= 3 && !term.includes('.') && link.description) {
			const text = `${name} ${link.description.toLowerCase()}`;
			if (words.every((word) => text.includes(word)))
				related.push({ ...link, related: true });
		}
	}
	return [...direct, ...related];
}
