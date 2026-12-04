import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { expectOk } from 'wellcrafted/testing';
import { type Note, notes, type Recording } from '../platform/notes.ts';
import { recordings } from './recordings';

/** Edit the note `before` (or audio with none) to say `text`; answers the note written. */
async function edited(before: Recording | undefined, text: string) {
	spyOn(notes, 'read').mockResolvedValue({
		data: before ? [{ id: 'a', recording: before, text: 'old' }] : [],
		error: null,
	});
	const written: Note[] = [];
	spyOn(notes, 'write').mockImplementation(async (note) => {
		written.push(note);
		return { data: null, error: null };
	});
	expectOk(await recordings.edit({ id: 'a', text }));
	expect(written).toHaveLength(1);
	return written[0];
}

afterEach(() => mock.restore());

test('an edit changes the text and leaves what became of the recording as it was', async () => {
	const befores: Recording[] = [
		{
			status: 'copied',
			durationMs: 4200,
			original: 'helo',
			problem: 'NotPasted',
			reason: 'macOS has not allowed pasting',
		},
		{ status: 'pasted', durationMs: 1 },
		{ status: 'kept', durationMs: 900, problem: 'NoSpeech' },
		{
			status: 'failed',
			durationMs: 900,
			problem: 'NotTranscribed',
			reason: 'The server said 500',
		},
		{ status: 'transcribing', durationMs: 7 },
	];
	for (const recording of befores)
		expect(await edited(recording, 'typed by hand')).toEqual({
			id: 'a',
			recording,
			text: 'typed by hand',
		});
});

test('an edit of audio with no note writes one, with no length to state', async () => {
	expect(await edited(undefined, 'typed by hand')).toEqual({
		id: 'a',
		recording: { status: 'copied', durationMs: 0 },
		text: 'typed by hand',
	});
});

test('an edit whose note cannot be read writes nothing', async () => {
	spyOn(notes, 'read').mockResolvedValue({ data: null, error: 'denied' });
	const write = spyOn(notes, 'write');
	const { error } = await recordings.edit({ id: 'a', text: 'typed' });
	expect(error?.name).toBe('ReadFailed');
	expect(write).not.toHaveBeenCalled();
});
