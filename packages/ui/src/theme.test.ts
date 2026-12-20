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
function colour(recipe: string, hue: number, tint: number, softness: number) {
	const expression = recipe
		.replaceAll('var(--hue)', String(hue))
		.replaceAll('var(--tint)', String(tint))
		.replaceAll('var(--surface-step)', String(softness));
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
	test.each([0, 0.25, 0.5, 0.75, 1])(
		`${mode} page colours at softness %d stay in sRGB with at least 6.3:1 text contrast across hues and tints`,
		(softness) => {
			const block = css.split(`${selector} {`)[1]?.split('}')[0];
			if (!block) throw new Error(`Missing ${mode} palette`);
			const recipes = [
				...block.matchAll(/--generated-([\w-]+):\s*oklch\(([\s\S]+?)\);/g),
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
						rgb: linearRgb(colour(recipe, hue, tint, softness)),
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
		},
	);
}

const controls = readFileSync(
	new URL('./controls.css', import.meta.url),
	'utf8',
);

test('Select distinguishes keyboard highlight from the checked option', () => {
	const item = readFileSync(
		new URL('./SelectItem.svelte', import.meta.url),
		'utf8',
	);
	const content = readFileSync(
		new URL('./SelectContent.svelte', import.meta.url),
		'utf8',
	);
	expect(item).toContain('data-highlighted:bg-accent');
	expect(content).not.toContain('bg-popover/');
	expect(item).toContain('{#if state.selected}<CheckIcon');
	expect(controls).not.toContain('[data-slot="select-item"][data-selected]');
});

test('default theme reserves lift for explicit raised controls', () => {
	expect(controls).not.toMatch(
		/--(?:key-step|press-depth|press-space|dip|control-weight)\b/,
	);
	expect(controls).toMatch(
		/\[data-variant="raised"\]\s*\{[^}]*--button-lift: 4px/,
	);
	expect(controls).not.toMatch(
		/--(?:groove-shadow|hollow-edge|control-edge|control-border|field-filled-shadow-shape)/,
	);
});

test('stock fields share input edges and visible focus rings', () => {
	for (const name of ['Input', 'Textarea', 'SelectTrigger']) {
		const source = readFileSync(
			new URL(`./${name}.svelte`, import.meta.url),
			'utf8',
		);
		expect(source).toContain('border-input');
		expect(source).toContain('focus-visible:ring-3');
	}
});

test('selected segments and tabs keep their tint and readable text across app hues', () => {
	const recipes = Array.from(
		controls.matchAll(
			/oklch\(from var\(--group-accent\) (\d+)% min\(c, ([\d.]+)\) h\)/g,
		),
		([, l, c]) =>
			(h: number, chroma: number) =>
				luminance(linearRgb([Number(l) / 100, Math.min(chroma, Number(c)), h])),
	);
	const [day, night, dayText, nightText] = recipes;
	if (!day || !night || !dayText || !nightText)
		throw Error('Missing group colours');
	expect(day(0, 0)).toBeCloseTo(0.86 ** 3, 5);
	expect(night(0, 0)).toBeCloseTo(0.46 ** 3, 5);
	for (let hue = 0; hue < 360; hue += 5) {
		for (const c of [0, 0.04, 0.08, 0.2]) {
			expect(
				(day(hue, c) + 0.05) / (dayText(hue, c) + 0.05),
			).toBeGreaterThanOrEqual(6);
			expect(
				(nightText(hue, c) + 0.05) / (night(hue, c) + 0.05),
			).toBeGreaterThanOrEqual(6);
		}
	}
});
