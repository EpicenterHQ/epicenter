import { afterAll, expect, test } from 'bun:test';

import { collectionOwnsNavigation } from './list-navigation.js';

class Collection {
	dataset: { variant?: string } = {};
	visible = true;
	hidden = false;
	secondary = false;
	parent: Collection | null = null;
	ownerDocument = { querySelectorAll: () => collections };
	getClientRects() {
		return this.visible ? [{}] : [];
	}
	closest(selector: string): Collection | null {
		if (selector.includes('inert'))
			return this.hidden ? this : (this.parent?.closest(selector) ?? null);
		if (selector.startsWith('nav')) return this.secondary ? this : null;
		return this.parent ?? this;
	}
}
let collections: Collection[] = [];
const original = globalThis.Element;
Object.assign(globalThis, { Element: Collection });
afterAll(() => Object.assign(globalThis, { Element: original }));
const owns = (list: Collection, target: Collection | null = null) =>
	collectionOwnsNavigation(
		list as unknown as HTMLElement,
		target as unknown as EventTarget,
	);

test('unfocused navigation chooses the content list ahead of a sidebar, regardless of registration order', () => {
	const nav = new Collection();
	nav.dataset.variant = 'menu';
	const inbox = new Collection();
	const second = new Collection();
	collections = [nav, inbox, second];
	expect(owns(nav)).toBe(false);
	expect(owns(inbox)).toBe(true);
	expect(owns(second)).toBe(false);
});

test('focus chooses its own collection, including navigation lists and feeds', () => {
	const nav = new Collection();
	nav.dataset.variant = 'menu';
	const inbox = new Collection();
	const row = new Collection();
	row.parent = nav;
	collections = [inbox, nav];
	expect(owns(nav, row)).toBe(true);
	expect(owns(inbox, row)).toBe(false);
	const feed = new Collection();
	collections = [feed, inbox];
	expect(owns(inbox)).toBe(false);
	expect(owns(inbox, inbox)).toBe(true);
});

test('mounted CSS-hidden, inert, aria-hidden and closed-dialog lists cannot claim navigation', () => {
	const hidden = new Collection();
	const inbox = new Collection();
	collections = [hidden, inbox];
	hidden.visible = false;
	expect(owns(hidden)).toBe(false);
	expect(owns(inbox)).toBe(true);
	hidden.visible = true;
	hidden.hidden = true;
	expect(owns(hidden, hidden)).toBe(false);
	expect(owns(inbox)).toBe(true);
});

test('a sidebar remains secondary even when its list uses a content variant', () => {
	const sidebar = new Collection();
	sidebar.secondary = true;
	const inbox = new Collection();
	collections = [sidebar, inbox];
	expect(owns(sidebar)).toBe(false);
	expect(owns(inbox)).toBe(true);
	expect(owns(sidebar, sidebar)).toBe(true);
});
