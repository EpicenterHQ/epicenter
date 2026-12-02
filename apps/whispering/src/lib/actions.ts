/**
 * Everything a person, the pill or a shortcut can ask Whispering to do, as
 * Epicenter actions: one list for the screens, the palette and, later, the
 * `whispering` command. `(app)/+layout.svelte` builds it once from the real
 * dictation and runs it through `run.ts`.
 *
 * Each action answers JSON: an error keeps its fixed name, its message and
 * its `fix`, and leaves its `cause` behind, since an `Error` crosses as `{}`
 * and the message already says what the cause said.
 */
import { defineAction, Err, field, Ok } from '@epicenter/app/action';
import { Type } from 'typebox';
import {
	defineErrors,
	extractErrorMessage,
	type InferErrors,
} from 'wellcrafted/error';
import { runMutation, runQuery } from 'wellcrafted/query';
import { type Result, tryAsync } from 'wellcrafted/result';
import { SCHEMA } from './data/settings';
import type {
	AudioSource,
	DictationFailure,
	Fix,
	HandsFree,
	Text,
	TextFailure,
	Toggled,
} from './dictation-view';
import { copyText } from './platform';
import { queryClient, recordingsQueries, settingsMutations } from './queries';
import { isShortcut } from './shortcut';

/** The dictation calls the actions make; `dictation.svelte.ts`'s `dictation` is the real one. */
type Dictation = {
	toggle(): Promise<Result<Toggled, DictationFailure>>;
	cancel(): Promise<Result<{ cancelled: boolean }, DictationFailure>>;
	setHandsFree(
		on: boolean,
	): Promise<Result<{ listening: boolean }, DictationFailure>>;
	handsFree(): HandsFree;
	textOf(source: AudioSource): Promise<Result<Text, TextFailure>>;
};

/**
 * An absolute path on macOS, Linux or Windows. The app's working folder is
 * not the caller's, so a relative path would name some other file; Rust
 * refuses one too, and this refuses it before anything runs.
 */
const ABSOLUTE_PATH = '^(/|[A-Za-z]:[\\\\/])';

const CopyLatestError = defineErrors({
	/** The recordings could not be listed. */
	RecordingsNotRead: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
	/** There is no recording yet, or the latest one has no text. */
	NothingToCopy: ({ why }: { why: string }) => ({ message: why }),
	/** The clipboard refused the text. */
	TranscriptNotCopied: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
});
export type CopyLatestFailure = InferErrors<typeof CopyLatestError>;

const SetError = defineErrors({
	NothingToChange: () => ({ message: 'Nothing to change' }),
	InvalidShortcut: ({ key }: { key: string }) => ({
		key,
		message: `Enter a shortcut like Control+KeyD or F5 for ${key}.`,
	}),
});

/** A dictation answer as an action answers it: the failure's name, message and fix, without its cause. */
async function answered<
	T,
	E extends { name: string; message: string; fix?: Fix },
>(call: Promise<Result<T, E>>) {
	const { data, error } = await call;
	if (error === null) return Ok(data);
	// Destructured, the name widens to string; it is still `E`'s fixed name.
	const { name, message, fix } = error;
	return Err({ name: name as E['name'], message, fix });
}

export function createActions(dictation: Dictation) {
	return {
		'toggle-recording': defineAction({
			description: 'Start a take, or stop the one under way',
			input: {},
			run: () => answered(dictation.toggle()),
		}),
		'cancel-recording': defineAction({
			description: 'Stop the take under way and keep nothing',
			input: {},
			run: () => answered(dictation.cancel()),
		}),
		'toggle-hands-free': defineAction({
			description: 'Turn hands-free on, or off',
			input: {},
			run: () =>
				answered(
					dictation.setHandsFree(dictation.handsFree().kind !== 'listening'),
				),
		}),
		'copy-latest': defineAction({
			description: 'Copy the latest transcript',
			input: {},
			async run() {
				const listed = await runQuery(queryClient, recordingsQueries.list());
				if (listed.error)
					return CopyLatestError.RecordingsNotRead({ cause: listed.error });
				// The list is oldest first.
				const latest = listed.data.at(-1);
				if (!latest)
					return CopyLatestError.NothingToCopy({
						why: 'There is no recording yet.',
					});
				if (!latest.transcript)
					return CopyLatestError.NothingToCopy({
						why: 'The latest recording has no text.',
					});
				const { error } = await tryAsync({
					try: () => copyText(latest.transcript),
					catch: (cause) => CopyLatestError.TranscriptNotCopied({ cause }),
				});
				if (error) return Err(error);
				return Ok({ id: latest.id });
			},
		}),
		'transcribe-file': defineAction({
			description: 'Transcribe an audio file',
			input: {
				path: field.text({
					description:
						'The audio file to transcribe, as a full path like /Users/me/talk.m4a.',
					pattern: ABSOLUTE_PATH,
				}),
			},
			// Answers the text and nothing else: it saves no recording and
			// never copies or pastes, so a caller cannot type into the app
			// in front.
			run: ({ path }) => answered(dictation.textOf({ kind: 'file', path })),
		}),
		set: defineAction({
			description: 'Change one or more settings',
			input: Type.Partial(SCHEMA).properties,
			async run(change) {
				const entries = Object.entries(change);
				if (entries.length === 0) return SetError.NothingToChange();
				for (const [key, value] of entries) {
					if (
						key.startsWith('shortcut.') &&
						typeof value === 'string' &&
						value !== '' &&
						!isShortcut(value)
					)
						return SetError.InvalidShortcut({ key });
				}
				const { error } = await runMutation(
					queryClient,
					settingsMutations.update,
					change,
				);
				if (error !== null) {
					const { name, message } = error;
					return Err({ name, message });
				}
				return Ok(null);
			},
		}),
	};
}

export type Actions = ReturnType<typeof createActions>;
export type ActionName = keyof Actions;
