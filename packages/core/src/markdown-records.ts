import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { validRecordKey } from './cloud-http.js';
import { prepareEpicenter, removeFile, replaceWithMode } from './disk.js';
import type { SourceStore } from './record-store.js';
import { check, limit, validateProposal } from './record-text.js';

// Compare possible aliases without changing the actual ID or file name.
const slot = (name: string) =>
	name.normalize('NFC').toLowerCase().normalize('NFC');

function filename(key: string) {
	if (
		!validRecordKey(key) ||
		/[<>:"|?*]/.test(key) ||
		/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(key)
	)
		throw Error('Invalid Markdown record key.');
	return key + '.md';
}

/** Like typed edits, compare and replace synchronously in one server turn.
 * The host must coordinate other processes writing to the same directory.
 */
export function markdownRecords(home: string, collection: string): SourceStore {
	const root = join(home, 'data');
	const folder = join(root, collection);
	function names() {
		if (!lstatSync(root).isDirectory() || !lstatSync(folder).isDirectory())
			throw Error('Expected a registered Markdown directory.');
		return readdirSync(folder);
	}
	function read(name: string) {
		const path = join(folder, name);
		const stat = lstatSync(path);
		if (!stat.isFile() || stat.size > limit)
			throw Error('Expected a regular record file up to 256 KiB.');
		const source = new TextDecoder('utf-8', {
			fatal: true,
			ignoreBOM: true,
		}).decode(readFileSync(path));
		check(source);
		return { source, mode: stat.mode & 0o777 };
	}
	function lookup(key: string) {
		const name = filename(key);
		const target = slot(name);
		const files = names();
		if (files.some((file) => file !== name && slot(file) === target))
			throw Error('Ambiguous Markdown filename.');
		if (files.includes(name)) return read(name);
		// Some filesystems fold additional spellings beyond NFC and lowercase.
		if (lstatSync(join(folder, name), { throwIfNoEntry: false }))
			throw Error('Ambiguous Markdown filename.');
		return null;
	}
	return {
		async get(key) {
			return lookup(key)?.source ?? null;
		},
		async entries() {
			const rows: [string, string][] = [];
			const seen = new Set<string>();
			for (const name of names()) {
				if (!name.endsWith('.md') || name === '.md') continue;
				const key = name.slice(0, -3);
				filename(key);
				const identity = slot(name);
				if (seen.has(identity)) throw Error('Ambiguous Markdown filename.');
				seen.add(identity);
				rows.push([key, read(name).source]);
			}
			return rows.sort(([a], [b]) =>
				Buffer.compare(Buffer.from(a), Buffer.from(b)),
			);
		},
		async apply(key, { base, next }) {
			validateProposal(base, next);
			const saved = lookup(key);
			const current = saved?.source ?? null;
			if (current === next) return { ok: true };
			if (current !== base) return { ok: false, current };
			const path = join(folder, filename(key));
			if (next === null) removeFile(path);
			else {
				check(next);
				replaceWithMode(
					path,
					next,
					prepareEpicenter(home).tmp,
					saved?.mode ?? 0o600,
				);
			}
			return { ok: true };
		},
	};
}
