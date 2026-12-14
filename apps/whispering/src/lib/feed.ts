/**
 * The feed's pure rules: day headings, search matches and the words around them,
 * a length as a clock, and how much was dictated. Nothing here reads a file.
 */

import { localDay } from '@epicenter/core/browser';
import type { Dictation } from './bindings.gen.ts';
import type { Listed } from './result.ts';

export type HistoryItem = Listed | ReturnType<typeof savedTextRow>;

export function isRecording(item: HistoryItem): item is Listed {
	return !('kept' in item);
}

/** Preserve the native ordering in each tab. Prefix only the UI key so an
 * open recording cannot be mistaken for a saved copy with the same ID. */
export function savedTextRow(kept: Dictation) {
	return {
		id: `kept:${kept.id}`,
		at: kept.at ?? null,
		text: kept.body,
		kept,
	};
}

/** Each tab reports its own matches even when the other tab is visible. */
export function searchHistory<T extends { text: string }>(
	items: T[],
	query: string,
) {
	return query.trim()
		? items.filter((item) => matches(item.text, query))
		: items;
}

/** Whether `text` holds every word of `query`, ignoring case. */
export function matches(text: string, query: string): boolean {
	const haystack = text.toLowerCase();
	return query
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean)
		.every((word) => haystack.includes(word));
}

/** "Today", "Yesterday", or the date, with the year only when it is not this year's. */
export function dayLabel(at: Date, now = new Date()): string {
	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	if (localDay(at) === localDay(now)) return 'Today';
	if (localDay(at) === localDay(yesterday)) return 'Yesterday';
	return at.toLocaleDateString(undefined, {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
	});
}

/**
 * `items` in runs of one local day each, in the order given. Each run is
 * labelled once, as it starts: a person can have 15,000 recordings, and a
 * date in words costs far more than the day as digits.
 */
export function groupByDay<T extends { at: number | null }>(
	items: T[],
	now = new Date(),
): { label: string; items: T[] }[] {
	const groups: { day: string; label: string; items: T[] }[] = [];
	for (const item of items) {
		const at = item.at === null ? undefined : new Date(item.at);
		const day = at ? localDay(at) : '';
		const last = groups.at(-1);
		if (last?.day === day) last.items.push(item);
		else
			groups.push({
				day,
				label: at ? dayLabel(at, now) : 'Unknown date',
				items: [item],
			});
	}
	return groups;
}

/**
 * How much has been dictated: the days with a recording, the words in
 * every transcript, and the pace. The pace counts only recordings that have
 * both text and a length, and is undefined until one does.
 */
export function usage(
	recordings: {
		at: number | null;
		note: { durationMs: number } | null;
		text: string;
	}[],
): { days: number; words: number; wordsPerMinute: number | undefined } {
	const days = new Set<string>();
	let words = 0;
	let timedWords = 0;
	let timedMs = 0;
	for (const { at, note, text } of recordings) {
		const durationMs = note?.durationMs;
		if (at !== null) days.add(localDay(new Date(at)));
		const count = text.split(/\s+/).filter(Boolean).length;
		words += count;
		if (count && durationMs) {
			timedWords += count;
			timedMs += durationMs;
		}
	}
	return {
		days: days.size,
		words,
		wordsPerMinute: timedMs
			? Math.round(timedWords / (timedMs / 60_000))
			: undefined,
	};
}

/** `0:42`, `12:05`, or `1:02:05`. */
export function formatDuration(ms: number): string {
	const total = Math.round(ms / 1000);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A run of text, and whether it is a word the search asked for. */
type Part = { text: string; hit: boolean };

/**
 * The words of `text` around the first word of `query` it holds, about
 * `width` characters, with each searched word marked, so a list row shows
 * why it matched. With no query, or no match, the start of the text.
 */
export function excerpt(text: string, query: string, width = 80): Part[] {
	const flat = text.replace(/\s+/g, ' ').trim();
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const lower = flat.toLowerCase();
	const first = Math.min(
		...words.map((word) => lower.indexOf(word)).filter((at) => at >= 0),
	);
	// A third of the width before the hit, but no later than shows the end
	// in full: a short text is shown from its start.
	let start = Number.isFinite(first)
		? Math.max(0, Math.min(first - Math.floor(width / 3), flat.length - width))
		: 0;
	// Start on a word, not inside one.
	if (start > 0) start = flat.indexOf(' ', start) + 1 || start;
	let end = Math.min(flat.length, start + width);
	// End on a word too, unless that leaves nothing.
	if (end < flat.length)
		end = flat.lastIndexOf(' ', end) > start ? flat.lastIndexOf(' ', end) : end;
	const shown = `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
	if (!words.length) return [{ text: shown, hit: false }];
	const escaped = words.map((word) =>
		word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
	);
	return shown
		.split(new RegExp(`(${escaped.join('|')})`, 'i'))
		.filter(Boolean)
		.map((piece) => ({
			text: piece,
			hit: words.includes(piece.toLowerCase()),
		}));
}
