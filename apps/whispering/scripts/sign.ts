#!/usr/bin/env bun
/** Sign only the final installer for this host. Never give the compiler this key. */
import assert from 'node:assert/strict';

import { $ } from 'bun';

import { installers, macUpdate, version } from './version';

const host = process.platform;
assert(host === 'linux' || host === 'win32' || host === 'darwin');
assert(process.env.TAURI_SIGNING_PRIVATE_KEY, 'Missing Tauri signing key');
const names = [installers[host]];
if (host === 'darwin') names.push(macUpdate);
for (const name of names) {
	const file = `installers/${name}`;
	await $`bunx --bun --no-install tauri signer sign --app-version ${version} ${file}`;
	assert(Bun.file(`${file}.sig`).size > 0);
}
