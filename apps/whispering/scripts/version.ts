import assert from 'node:assert/strict';

const manifest = Bun.TOML.parse(
	await Bun.file(new URL('../src-tauri/Cargo.toml', import.meta.url)).text(),
);
assert('package' in manifest);
const pkg = manifest.package;
assert(
	pkg &&
		typeof pkg === 'object' &&
		'version' in pkg &&
		typeof pkg.version === 'string',
);
export const version = pkg.version;
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);

export const installers = {
	darwin: `Whispering_${version}_aarch64.dmg`,
	linux: `Whispering_${version}_amd64.deb`,
	win32: `Whispering_${version}_x64-setup.exe`,
};

// macOS installs the app inside the image. The updater needs that app as a tarball.
export const macUpdate = `Whispering_${version}_aarch64.app.tar.gz`;
export const assets = [...Object.values(installers), macUpdate];
export const tag = `whispering-v${version}`;
export const repo = 'EpicenterHQ/epicenter';
