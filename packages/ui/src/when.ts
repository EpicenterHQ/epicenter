/**
 * How a Message, Post or Row says when it was. An app hands over the timestamp it has, an ISO string, a number of
 * milliseconds or a Date, and the part picks the words: a clock in a conversation, how long ago in a feed,
 * and the short form in a row's corner. Words that are not a timestamp, such as "Yesterday", are shown as
 * they are.
 */
export type When = string | number | Date;

const ISO = /^\d{4}-\d{2}-\d{2}/;

/** The moment `when` names, or nothing when it is words. */
export function moment(when: When): Date | undefined {
	if (typeof when === 'string' && !ISO.test(when)) return undefined;
	const at = new Date(when);
	return Number.isNaN(at.getTime()) ? undefined : at;
}

const time = (at: Date) =>
	at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** The day, when it is not today: the weekday within a week, the date before that, with its year once it is another year. */
function day(at: Date, now: Date) {
	if (at.toDateString() === now.toDateString()) return undefined;
	const days = Math.abs(now.getTime() - at.getTime()) / 86_400_000;
	return days < 6
		? at.toLocaleDateString(undefined, { weekday: 'short' })
		: at.toLocaleDateString(undefined, {
				month: 'short',
				day: 'numeric',
				year: at.getFullYear() === now.getFullYear() ? undefined : 'numeric',
			});
}

/** A clock time today; the weekday with it within a week; the date with it before that. */
export function clock(at: Date, now = new Date()) {
	const on = day(at, now);
	return on ? `${on} ${time(at)}` : time(at);
}

/** A row's corner, which has room for one of the two: the time today, the weekday within a week, the date before that. The same days as `clock`. */
export function brief(at: Date, now = new Date()) {
	return day(at, now) ?? time(at);
}

/** "5m", "3h", "2d", then the date: how long ago, as a feed shows it. */
export function ago(at: Date, now = new Date()) {
	const minutes = Math.max(
		0,
		Math.round((now.getTime() - at.getTime()) / 60_000),
	);
	if (minutes < 1) return 'now';
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
	if (minutes < 7 * 24 * 60) return `${Math.round(minutes / (24 * 60))}d`;
	return at.toLocaleDateString(undefined, {
		month: 'short',
		day: 'numeric',
		year: at.getFullYear() === now.getFullYear() ? undefined : 'numeric',
	});
}
