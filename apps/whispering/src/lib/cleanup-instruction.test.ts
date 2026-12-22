import { expect, test } from 'bun:test';

import { DEFAULT_CLEANUP_PROMPT } from './bindings.gen.ts';
import {
	chooseStyle,
	hasLine,
	setLine,
	STYLES,
	SWITCHES,
} from './cleanup-instruction.ts';

const FILLER = SWITCHES[1].sentence;
const BULLETS = SWITCHES[4].sentence;
const AS_SAID = STYLES[0].sentence;
const TIDY = STYLES[1].sentence;
const FORMAL = STYLES[2].sentence;

/** A person's own instruction: their lines around two of the app's. */
const OWN = `Clean up my dictation.

I am a vet: keep drug names as I say them.
- ${FILLER}
  * Never use semicolons.
- ${AS_SAID}

Sign off with nothing.
`;

test('the built-in instruction is the first four switches and "As I said it", and every bullet has an owner', () => {
	expect(
		SWITCHES.map((item) => hasLine(DEFAULT_CLEANUP_PROMPT, item.sentence)),
	).toEqual([true, true, true, true, false]);
	expect(
		STYLES.map((style) => hasLine(DEFAULT_CLEANUP_PROMPT, style.sentence)),
	).toEqual([true, false, false]);

	const owned: string[] = [...SWITCHES, ...STYLES].map((item) => item.sentence);
	const bullets = DEFAULT_CLEANUP_PROMPT.split('\n')
		.filter((line) => /^\s*[-*]\s/.test(line))
		.map((line) => line.replace(/^\s*[-*]\s+/, '').trim());
	expect(bullets).toHaveLength(5);
	expect(bullets.filter((bullet) => !owned.includes(bullet))).toEqual([]);
});

test('a switch is on only when its sentence is a whole line, with or without a bullet marker', () => {
	const rows: [string, boolean][] = [
		[FILLER, true],
		[`- ${FILLER}`, true],
		[`* ${FILLER}`, true],
		[`   -  ${FILLER}  `, true],
		// Inside a longer line, or reworded, it reads as off.
		[`Please: ${FILLER}`, false],
		[`- ${FILLER} Keep "like".`, false],
		[`- ${FILLER.replace('(um, uh, you know)', '(um, uh)')}`, false],
	];
	for (const [line, on] of rows)
		expect(hasLine(`First.\n${line}\nLast.`, FILLER)).toBe(on);
});

test('turning a switch on appends its sentence as one bullet and changes nothing else', () => {
	expect(setLine(OWN, BULLETS, true)).toBe(`${OWN.trimEnd()}\n- ${BULLETS}\n`);
	expect(setLine('', BULLETS, true)).toBe(`- ${BULLETS}\n`);
	// Already on: nothing is added twice.
	expect(setLine(OWN, FILLER, true)).toBe(OWN);
});

test('turning a switch off removes its line alone, and the rest stays in place', () => {
	expect(setLine(OWN, FILLER, false)).toBe(OWN.replace(`- ${FILLER}\n`, ''));
	// Already off: the text comes back as it is.
	expect(setLine(OWN, BULLETS, false)).toBe(OWN);
});

test('choosing a style swaps the style line and leaves every other line in place', () => {
	const tidy = chooseStyle(OWN, TIDY);
	expect(tidy).toBe(
		`${OWN.replace(`- ${AS_SAID}\n`, '').trimEnd()}\n- ${TIDY}\n`,
	);
	expect(STYLES.map((style) => hasLine(tidy, style.sentence))).toEqual([
		false,
		true,
		false,
	]);
	const formal = chooseStyle(tidy, FORMAL);
	expect(STYLES.map((style) => hasLine(formal, style.sentence))).toEqual([
		false,
		false,
		true,
	]);
	// The style already chosen: nothing moves.
	expect(chooseStyle(formal, FORMAL)).toBe(formal);
});

test('a text holding two styles by hand is left with the one chosen', () => {
	const both = `- ${TIDY}\nMine.\n- ${FORMAL}\n`;
	expect(chooseStyle(both, FORMAL)).toBe(`Mine.\n- ${FORMAL}\n`);
});
