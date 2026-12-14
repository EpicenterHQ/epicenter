// Loopback only. The trial passes a device token directly to the selected
// folder. There is no public pairing endpoint or background worker.
import type { Change, Status, Store } from './store.ts';

type RequestBody =
	| { kind: 'list'; after: string }
	| { kind: 'get'; id: string }
	| { kind: 'apply'; change: Change };

export function serve(home: Store) {
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch(request) {
			const token = request.headers.get('Authorization');
			if (!token || !home.accepts(token))
				return new Response(null, { status: 403 });
			const input: RequestBody = await request.json();
			if (
				!home.accepts(token) ||
				request.headers.get('X-Home') !== home.pairing().home
			)
				return new Response(null, { status: 403 });
			switch (input.kind) {
				case 'list':
					return Response.json(home.page(input.after));
				case 'get':
					return Response.json(home.read(input.id) ?? null);
				case 'apply':
					return Response.json(home.apply(input.change));
			}
			return new Response(null, { status: 400 });
		},
	});
	return {
		url: server.url.href,
		async [Symbol.asyncDispose]() {
			await server.stop(true);
		},
	};
}

export function connection(device: Store, url: string) {
	const pairing = device.pairing();
	if (!pairing.device) throw Error('Disconnected');
	const { home } = pairing;
	const token = pairing.device;

	function check() {
		if (device.pairing().device !== token) throw Error('Disconnected');
	}
	async function request(input: RequestBody) {
		check();
		const response = await fetch(url, {
			method: 'POST',
			redirect: 'error',
			headers: {
				Authorization: token,
				'X-Home': home,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(input),
		});
		if (!response.ok) throw Error('Home refused this device.');
		const reply = await response.json();
		check();
		return reply;
	}
	return {
		async page(after: string): Promise<Status[]> {
			return request({ kind: 'list', after });
		},
		async read(id: string): Promise<(Status & { text?: string }) | null> {
			return request({ kind: 'get', id });
		},
		async apply(change: Change): Promise<Status> {
			return request({ kind: 'apply', change });
		},
	};
}

async function catalog(
	side: Pick<Store, 'page'> | Pick<ReturnType<typeof connection>, 'page'>,
) {
	const rows = new Map<string, Status>();
	let after = '';
	for (;;) {
		const page = await side.page(after);
		if (!page.length) return rows;
		for (const entry of page) {
			if (entry.id <= after) throw Error('Invalid page order');
			rows.set(entry.id, entry);
			after = entry.id;
		}
	}
}

export async function sync(device: Store, url: string) {
	const remote = connection(device, url);
	const local = await catalog(device);
	const home = await catalog(remote);
	const review = new Set<string>();
	const uploaded: string[] = [];
	const downloaded: string[] = [];
	for (const id of new Set([...local.keys(), ...home.keys()])) {
		const here = local.get(id);
		const there = home.get(id);
		if (here?.review || there?.review) review.add(id);
		if (here && there && here.digest !== there.digest) {
			review.add(id);
			continue;
		}
		// A missing or modified file may need attention, but never cancels a delete.
		if (here?.deleted || there?.deleted) {
			if (!here?.deleted && there && device.apply(there).review) review.add(id);
			if (!there?.deleted && here && (await remote.apply(here)).review)
				review.add(id);
			continue;
		}
		if (review.has(id) || (here && there)) continue;
		if (here) {
			const value = device.read(id);
			if (!value || value.review) {
				review.add(id);
				continue;
			}
			const receipt = await remote.apply(value);
			if (receipt.id !== id || receipt.digest !== here.digest) review.add(id);
			else if (receipt.deleted) {
				if (device.apply(receipt).review || receipt.review) review.add(id);
			} else if (receipt.review) review.add(id);
			else uploaded.push(id);
		} else if (there) {
			const value = await remote.read(id);
			if (
				!value ||
				value.review ||
				value.digest !== there.digest ||
				value.id !== id
			) {
				review.add(id);
				continue;
			}
			const result = device.apply(value);
			if (result.review) review.add(id);
			else if (!result.deleted) downloaded.push(id);
		}
	}
	return { uploaded, downloaded, review: [...review] };
}
