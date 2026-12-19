import type { ActionListing } from '../src/call.js';
import type { Catalog } from './model.js';

type Destination = {
	id: string;
	title: string;
	description?: string;
	address?: string;
	detail?: string;
	app?: string;
};
type AppLink = Destination & {
	group: 'Apps' | 'Action lists';
	app: string;
	icon?: string;
};
export type Link =
	| AppLink
	| ConsoleAction
	| (Destination & {
			group: 'Collections';
			collection: Catalog['collections'][number];
	  })
	| (Destination & { group: 'Files' | 'Records' | 'Views' });

// Always call the chosen address. Only discovery and interrupted runs
// group aliases under the first address’s identity.
export function resolveAction(
	app: string,
	action: ActionListing,
	presentation?: Catalog['presentation'],
) {
	const address = `${app}.${action.name}`;
	const { shared, title, ...options } = presentation?.[address] ?? {};
	const words = action.name.replaceAll('-', ' ');
	return {
		...action,
		...options,
		group: 'Actions' as const,
		id: `#/actions/${app}/${action.name}`,
		app,
		address,
		identity: shared ?? address,
		title: title ?? words.charAt(0).toUpperCase() + words.slice(1),
	};
}
export type ConsoleAction = ReturnType<typeof resolveAction>;

export const views = [
	{ id: '#/apps', title: 'Apps' },
	{ id: '#/data', title: 'Data' },
	{ id: '#/files', title: 'Files' },
] as const;

// The address is also the picker's stable identity. App, action and
// collection names are validated slugs. File paths and record IDs are not.
export function catalogLinks(home: Catalog): Link[] {
	const tiles = new Map(home.tiles.map((tile) => [tile.app, tile]));
	const links: Link[] = views.map((view) => ({ ...view, group: 'Views' }));

	for (const app of home.apps) {
		const tile = tiles.get(app.name);
		const actions = app.actions.map((action) =>
			resolveAction(app.name, action, home.presentation),
		);
		const path = `#/actions/${app.name}`;
		links.push({
			id: tile ? `/apps/${app.name}/` : path,
			group: tile ? 'Apps' : 'Action lists',
			title: tile?.name ?? app.name,
			app: app.name,
			description: app.description,
			icon: tile?.icon,
		});
		links.push(...actions);
	}
	for (const collection of home.collections) {
		links.push({
			id: `#/data/${collection.name}`,
			title: collection.name,
			group: 'Collections',
			collection,
			description: collection.description,
		});
	}
	const order = ['Views', 'Apps', 'Action lists', 'Collections', 'Actions'];
	return links.sort(
		(a, b) =>
			order.indexOf(a.group) - order.indexOf(b.group) ||
			a.title.localeCompare(b.title) ||
			a.id.localeCompare(b.id),
	);
}

export function isApp(link: Link): link is AppLink {
	return link.group === 'Apps' || link.group === 'Action lists';
}

// The UI kit already decoded each segment. An encoded slash inside a
// record ID is one segment, while an extra path segment is a different URL.
export function resolvePage(
	links: readonly Link[],
	view: string,
	parts: readonly string[],
) {
	const [name, id] = parts;
	if (view === 'files') return { directory: 'files' as const };
	if (!parts.length && (view === 'apps' || view === 'data'))
		return { directory: view } as const;
	if (view === 'actions') {
		for (const link of links) {
			if (link.app !== name) continue;
			if (parts.length === 1 && isApp(link))
				return { directory: 'actions' as const, scope: link };
			if (parts.length === 2 && link.group === 'Actions' && link.name === id)
				return { action: link };
		}
		return {
			problem: parts.length === 1 ? 'App unavailable.' : 'Action unavailable.',
		};
	}
	if (view === 'data') {
		for (const link of links) {
			if (link.group !== 'Collections' || link.collection.name !== name)
				continue;
			if (parts.length > 2 || id === '')
				return { problem: 'This record is unavailable.' };
			return { collection: link.collection, selected: id };
		}
		return { problem: 'Collection unavailable.' };
	}
	return { problem: 'Page unavailable.' };
}

export type Match = Link & { related?: boolean };

export function discover(
	links: readonly Link[],
	query: string,
	within?: { app: string },
): Match[] {
	const onlyActions = !!within || query.trimStart().startsWith('>');
	const term = query.trim().replace(/^>/, '').trim().toLowerCase();
	const words = term.split(/\s+/);
	// The app filter must never return another app whose name ends the same way.
	const scope = /^([a-z][a-z0-9-]*)\./.exec(term)?.[1];
	const direct: Match[] = [];
	const related: Match[] = [];
	for (const link of links) {
		const action = link.group === 'Actions';
		if (onlyActions && !action) continue;
		if (within && within.app !== link.app) continue;
		if (action && scope && scope !== link.app) continue;
		if (action && term === link.address) {
			direct.unshift(link);
			continue;
		}
		if (action && link.addressOnly) continue;
		if (
			!term &&
			!onlyActions &&
			(action ||
				link.group === 'Views' ||
				link.group === 'Records' ||
				link.group === 'Files')
		)
			continue;
		const name =
			`${link.title} ${link.address ?? ''} ${link.app ?? ''} ${link.detail ?? ''}`.toLowerCase();
		if (words.every((word) => name.includes(word))) {
			direct.push(link);
		} else if (term.length >= 3 && !term.includes('.') && link.description) {
			const text = `${name} ${link.description.toLowerCase()}`;
			if (words.every((word) => text.includes(word)))
				related.push({ ...link, related: true });
		}
	}
	// Prefer a direct match over a description. For equally good matches,
	// show the first address if it is in this directory.
	const matches = [...direct, ...related];
	const best = new Map<string, Match>();
	for (const item of matches) {
		if (item.group !== 'Actions') continue;
		const previous = best.get(item.identity);
		if (previous?.address === term) continue;
		if (
			!previous ||
			(previous.related === item.related && item.address === item.identity)
		)
			best.set(item.identity, item);
	}
	return matches.filter(
		(item) => item.group !== 'Actions' || best.get(item.identity) === item,
	);
}
