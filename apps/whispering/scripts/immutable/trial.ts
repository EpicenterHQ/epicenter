import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore, openStore } from './store.ts';
import { serve, sync } from './sync.ts';

/** The experiment cannot point at an installed Whispering or a real home. */
export function trial() {
	const root = mkdtempSync(join(tmpdir(), 'immutable-dictations-'));
	const homeId = randomUUID();
	const home = join(root, 'Home');
	const laptop = join(root, 'Laptop');
	const desktop = join(root, 'Desktop');
	for (const dir of [home, laptop, desktop]) createStore(dir, homeId);
	return {
		home,
		laptop,
		desktop,
		[Symbol.dispose]() {
			rmSync(root, { recursive: true, force: true });
		},
	};
}

if (import.meta.main) {
	using folders = trial();
	using home = openStore(folders.home);
	using desktop = openStore(folders.desktop);
	desktop.connect(home.authorize());
	let privateId: string;
	let shared: string;
	{
		using laptop = openStore(folders.laptop);
		privateId = laptop.save({ body: 'Private, before connecting.' });
		laptop.connect(home.authorize());
		shared = laptop.save({ body: 'An idea for my essay.' });
		console.log('Laptop saved two passages offline and closed.');
	}
	using laptop = openStore(folders.laptop);
	await using server = serve(home);
	const sent = await sync(laptop, server.url);
	const received = await sync(desktop, server.url);
	console.log(
		`Laptop sent ${sent.uploaded.length}. Desktop received ${received.downloaded.length}.`,
	);
	console.log('Desktop opens the Markdown file', desktop.read(shared)?.text);
	desktop.remove(shared);
	await sync(desktop, server.url);
	await sync(laptop, server.url);
	const copies = [laptop, home, desktop];
	if (
		!copies.every((store) => store.read(shared)?.deleted) ||
		!existsSync(laptop.file(privateId)) ||
		[home, desktop].some((store) => existsSync(store.file(privateId)))
	)
		throw Error('Unexpected sharing or deletion.');
	console.log(
		'Deleted the shared passage on all three computers. The private passage stayed on the laptop.',
	);
}
