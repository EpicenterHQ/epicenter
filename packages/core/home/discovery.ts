import type { ActionListing } from '../src/call.js';
import type { Catalog } from './model.js';

type Destination = {
	id: string;
	title: string;
	description?: string;
	address?: string;
	detail?: string;
	developer?: boolean;
	app?: string;
};
export type AppLink = Destination & {
	group: 'Apps' | 'Action lists';
	app: string;
	icon?: string;
	actionCount: number;
};
export type Link =
	| AppLink
	| ConsoleAction
	| (Destination & {
			group: 'Collections' | 'Files' | 'Records' | 'Views';
	  });

// Always call the chosen address. Only discovery and interrupted runs
// group aliases under the first mount's identity.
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
	{ id: '#/actions', title: 'Actions' },
	{ id: '#/files', title: 'Files' },
] as const;

// The address is also the picker's stable identity. App, action and
// collection names are validated slugs. File paths and record IDs are not.
export function catalogLinks(home: Catalog): Link[] {
	const tiles = new Map(home.tiles.map((tile) => [tile.app, tile]));
	const links: Link[] = views.map((view) => ({ ...view, group: 'Views' }));

	for (const app of home.apps) {
		const tile = tiles.get(app.name);
		const path = `#/actions/${app.name}`;
		links.push({
			id: tile ? `/apps/${app.name}/` : path,
			group: tile ? 'Apps' : 'Action lists',
			title: tile?.name ?? app.name,
			app: app.name,
			description: app.description,
			actionCount: app.actions.length,
			icon: tile?.icon,
		});
		for (const action of app.actions)
			links.push(resolveAction(app.name, action, home.presentation));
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
			a.title.localeCompare(b.title) ||
			a.id.localeCompare(b.id),
	);
}

export type Match = Link & { related?: boolean; folded?: boolean };

export function discover(links: readonly Link[], query: string): Match[] {
	const onlyActions = query.trimStart().startsWith('>');
	const term = query.trim().replace(/^>/, '').trim().toLowerCase();
	const words = term.split(/\s+/);
	// The app filter must never return another app whose name ends the same way.
	const scope = /^([a-z][a-z0-9-]*)\./.exec(term)?.[1];
	const direct: Match[] = [];
	const related: Match[] = [];
	for (const link of links) {
		const action = link.group === 'Actions';
		if (onlyActions && !action) continue;
		if (action && scope && scope !== link.app) continue;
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
			const browsing = !term || term === link.app || term === `${link.app}.`;
			direct.push(
				link.developer && browsing ? { ...link, folded: true } : link,
			);
		} else if (term.length >= 3 && !term.includes('.') && link.description) {
			const text = `${name} ${link.description.toLowerCase()}`;
			if (words.every((word) => text.includes(word)))
				related.push({ ...link, related: true });
		}
	}
	// Match first so typing an app name or a full address retains that route.
	// For an unqualified search prefer the first mount over its aliases.
	const matches = [...direct, ...related];
	const present = new Set(matches.map((item) => item.address));
	const seen = new Set<string>();
	return matches.filter((item) => {
		if (item.group !== 'Actions' || item.identity === item.address) return true;
		if (present.has(item.identity) || seen.has(item.identity)) return false;
		seen.add(item.identity);
		return true;
	});
}
