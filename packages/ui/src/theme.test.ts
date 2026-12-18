import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./palette.css', import.meta.url), 'utf8');
const roles = [
	'background',
	'card',
	'secondary',
	'muted',
	'foreground',
	'muted-foreground',
	'border',
] as const;

// Evaluate the shipped CSS arithmetic, rather than maintaining a second palette.
function colour(recipe: string, hue: number, tint: number) {
	const expression = recipe
		.replaceAll('var(--hue)', String(hue))
		.replaceAll('var(--tint)', String(tint));
	const channel = '(?:calc\\([^)]*\\)|[+-]?(?:[0-9]*\\.)?[0-9]+)';
	const match = new RegExp(
		`^\\s*(${channel})\\s+(${channel})\\s+(${channel})\\s*$`,
	).exec(expression);
	if (!match) throw new Error(`Invalid OKLCH: ${recipe}`);
	function evaluate(channel: string) {
		const arithmetic = channel.replace(/^calc\((.*)\)$/s, '$1');
		if (!/^[\d.\s+*/()-]+$/.test(arithmetic))
			throw new Error(`Invalid arithmetic: ${channel}`);
		return Number(new Function(`return (${arithmetic})`)());
	}
	const [, l, c, h] = match;
	if (l === undefined || c === undefined || h === undefined)
		throw new Error(`Invalid channels: ${recipe}`);
	return [evaluate(l), evaluate(c), evaluate(h)] as const;
}

// OKLab's inverse matrix gives linear sRGB, before gamma encoding or clipping.
function linearRgb([lightness, chroma, hue]: readonly [
	number,
	number,
	number,
]) {
	const angle = (hue * Math.PI) / 180;
	const a = chroma * Math.cos(angle);
	const b = chroma * Math.sin(angle);
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	] as const;
}

function luminance(rgb: readonly [number, number, number]) {
	const [r, g, b] = rgb.map((channel) => Math.min(1, Math.max(0, channel)));
	if (r === undefined || g === undefined || b === undefined)
		throw new Error('Invalid RGB');
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

for (const [mode, selector] of [
	['light', ':root'],
	['dark', '.dark'],
] as const) {
	test(`${mode} page colours stay in sRGB with at least 6.3:1 text contrast across hues and tints`, () => {
		const block = css.split(`${selector} {`)[1]?.split('}')[0];
		if (!block) throw new Error(`Missing ${mode} palette`);
		const recipes = [
			...block.matchAll(/--([\w-]+):\s*oklch\(([\s\S]+?)\);/g),
		].map((match) => {
			const [, role, recipe] = match;
			if (!role || !recipe) throw new Error(`Invalid recipe: ${match[0]}`);
			return { role, recipe };
		});
		expect(recipes.map(({ role }) => role).sort()).toEqual([...roles].sort());
		for (let hue = 0; hue <= 360; hue += 5) {
			for (let step = 0; step <= 20; step++) {
				const tint = step / 20;
				const colours = recipes.map(({ role, recipe }) => ({
					role,
					rgb: linearRgb(colour(recipe, hue, tint)),
				}));
				for (const { role, rgb } of colours) {
					for (const channel of rgb) {
						// Matrix rounding at neutral white needs a small numerical tolerance.
						expect(
							channel,
							`${role}, hue ${hue}, tint ${tint}`,
						).toBeGreaterThanOrEqual(-1e-7);
						expect(
							channel,
							`${role}, hue ${hue}, tint ${tint}`,
						).toBeLessThanOrEqual(1 + 1e-7);
					}
				}
				for (const text of colours.filter(({ role }) =>
					['foreground', 'muted-foreground'].includes(role),
				)) {
					for (const surface of colours.filter(({ role }) =>
						['background', 'card', 'secondary', 'muted'].includes(role),
					)) {
						const a = luminance(text.rgb);
						const b = luminance(surface.rgb);
						const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
						expect(
							ratio,
							`${text.role} on ${surface.role}, hue ${hue}, tint ${tint}`,
						).toBeGreaterThanOrEqual(6.3);
					}
				}
			}
		}
	});
}

const controls = readFileSync(
	new URL('./controls.css', import.meta.url),
	'utf8',
);
const product = readFileSync(new URL('./appearances/product.css', import.meta.url), 'utf8');

test('Personal and Product define the same control variables without repeating state rules', () => {
	const personal = readFileSync(new URL('./appearances/personal.css', import.meta.url), 'utf8');
	const names = (sheet: string) =>
		Array.from(sheet.replace(/\.dark\s*\{[^}]*\}/, '').matchAll(/^\s*(--[\w-]+):/gm), ([, name]) => name).sort();
	// Product also supplies a dark palette.
	expect(names(product)).toEqual(names(personal));
	for (const sheet of [personal, product]) {
		// Preset constants would mask changes to the root height, gutter or lift.
		expect(sheet).not.toMatch(/--(?:nav-height|field-padding|press-depth):/);
		expect(sheet).not.toMatch(/:(hover|active|disabled|focus)|\[data-|\[aria-/);
	}
});

test('Product field shadows leave the edge colour to the field or reply box', () => {
	expect(product).not.toContain('var(--edge)');
	expect(product).toContain('--field-shadow-shape: inset 0 0 0 1px');
	expect(product).toContain(
		'--field-filled-shadow-shape: var(--field-shadow-shape)',
	);
	for (const shape of ['--field-shadow-shape', '--field-filled-shadow-shape']) {
		expect(controls).toMatch(
			new RegExp(`var\\(${shape}\\)\\s+var\\(--edge\\)`),
		);
		expect(controls).toMatch(
			new RegExp(`var\\(${shape}\\)\\s+var\\(--input\\)`),
		);
	}
});

test('Product small corners retain 8px at the default 16px root size', () => {
	expect(product).toContain('--radius: 0.75rem');
	expect(product).toMatch(
		/@theme inline\s*\{[^}]*--radius-sm: calc\(var\(--radius\) - 4px\)/,
	);
});

test('Select puts the selection fill on the item that Bits UI marks selected', () => {
	const select = readFileSync(
		new URL('./Select.svelte', import.meta.url),
		'utf8',
	);
	expect(select).toMatch(/<Select\.Item\s[^>]*data-slot="select-item"/);
	expect(controls).toMatch(
		/\[data-slot="select-item"\]\[data-selected\]\s*\{\s*background: var\(--selected\)/,
	);
});

test('default theme raises only Unified primary controls and one input edge', () => {
	const entry = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');
	const unified = readFileSync(new URL('./appearances/unified.css', import.meta.url), 'utf8');
	expect(entry).toContain('appearances/unified.css');
	expect(unified).toMatch(/:root\s*\{[^}]*--key-step: 0px/);
	expect(unified).toMatch(/\.key\s*\{[^}]*--key-step: 4px[^}]*--control-radius: 9999px/);
	expect(unified).toContain('--field-filled-shadow-shape: var(--field-shadow-shape)');
	expect(controls).not.toMatch(/--(?:groove-shadow|hollow-edge|control-edge)/);
});
