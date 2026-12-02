/**
 * Everything Whispering can be asked to do, as Epicenter actions, in two
 * records: the window actions a person runs by name from a screen, the
 * pill, a shortcut or the palette, and the outside actions only the
 * `whispering` command or an agent calls, with input. `createActions`
 * spreads both into the one record `run.ts` runs; `(app)/+layout.svelte`
 * builds it once from the real dictation.
 *
 * Each action answers JSON: an error keeps its fixed name, its message and
 * its `fix`, and leaves its `cause` behind, since an `Error` crosses as `{}`
 * and the message already says what the cause said.
 */
import { defineAction, Err, field, Ok } from '@epicenter/core/action';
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
	DictationFailure,
	Fix,
	HandsFree,
	TextFailure,
	Toggled,
} from './dictation-view';
import { copyText } from './platform';
import { queryClient, recordingsQueries, settingsMutations } from './queries';

/** The dictation calls the actions make; `dictation.svelte.ts`'s `dictation` is the real one. */
type Dictation = {
	toggle(): Promise<Result<Toggled, DictationFailure>>;
	cancel(): Promise<Result<{ cancelled: boolean }, DictationFailure>>;
	setHandsFree(
		on: boolean,
	): Promise<Result<{ listening: boolean }, DictationFailure>>;
	handsFree(): HandsFree;
	textOf(path: string): Promise<Result<string, TextFailure>>;
};

/**
 * An absolute path on macOS or Linux, where the command runs. The app's
 * working folder is not the caller's, so a relative path would name some
 * other file; Rust refuses one too, and this refuses it before anything
 * runs.
 */
const ABSOLUTE_PATH = '^/';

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
});

/**
 * The settings `set` leaves out. A shortcut's keys are checked as they are
 * pressed on the Shortcuts screen, which is the one place they change.
 */
const NOT_SETTABLE = [
	'shortcut.toggle',
	'shortcut.hold',
	'shortcut.handsFree',
	'shortcut.escapeCancels',
] as const satisfies (keyof typeof SCHEMA.properties)[];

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

/**
 * What a person runs from a screen, the pill, a shortcut or the palette:
 * by name alone, with no input. The palette lists exactly these.
 */
function windowActions(dictation: Dictation) {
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
	};
}

/** A window action's name: what `perform` runs and the palette lists. */
export type WindowActionName = keyof ReturnType<typeof windowActions>;

/**
 * What only a caller outside the window runs, the `whispering` command or
 * an agent: each takes input the caller writes as JSON, and no screen
 * offers one. The `satisfies` refuses a window action's name here, which
 * the spread in `createActions` would overwrite without a word.
 */
function outsideActions(dictation: Dictation) {
	return {
		'transcribe-file': defineAction({
			description: 'Transcribe an audio file',
			input: {
				path: field.text({
					description:
						'The audio file to transcribe, as a full path like /Users/me/talk.m4a.',
					pattern: ABSOLUTE_PATH,
				}),
			},
			// Answers the text and nothing else, empty when no speech was
			// heard: it saves no recording and never copies or pastes, so a
			// caller cannot type into the app in front.
			run: ({ path }) => answered(dictation.textOf(path)),
		}),
		set: defineAction({
			description:
				'Change one or more settings. Shortcuts change on the Shortcuts screen.',
			input: Type.Partial(Type.Omit(SCHEMA, NOT_SETTABLE)).properties,
			async run(change) {
				if (Object.keys(change).length === 0) return SetError.NothingToChange();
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
	} satisfies Record<string, unknown> & { [K in WindowActionName]?: never };
}

/** Every action, window and outside, as `run` and the `whispering` command see them. */
export function createActions(dictation: Dictation) {
	return { ...windowActions(dictation), ...outsideActions(dictation) };
}

export type Actions = ReturnType<typeof createActions>;
export type ActionName = keyof Actions;
