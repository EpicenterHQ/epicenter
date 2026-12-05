/**
 * Everything Whispering can be asked to do, as Epicenter actions, in two
 * records: the window actions a person runs by name from a screen, the
 * pill, a shortcut or the palette, and the outside actions only the
 * `whispering` command or an agent calls, with input. `createActions`
 * spreads both into the one record `run.ts` runs; `(app)/+layout.svelte`
 * builds it once from the real dictation.
 */
import { defineAction, field, Ok } from '@epicenter/core/action';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { runQuery } from 'wellcrafted/query';
import type { Result } from 'wellcrafted/result';
import type {
	Cancelled,
	NotRecorded_Serialize as NotRecorded,
	Toggled_Serialize as Toggled,
} from './platform/bindings.gen.ts';
import { copyText } from './platform/clipboard.ts';
import { queryClient, recordingsQueries } from './queries';

/** The dictation calls the actions make; `dictation.svelte.ts`'s `dictation` is the real one. */
type Dictation = {
	/** Whether the microphone records now, and the id of the recording it handed over. */
	toggle(): Promise<Result<Toggled, NotRecorded>>;
	/** Whether there was a recording to throw away. It cannot fail. */
	cancel(): Promise<Cancelled>;
	/** The text of an audio file, or why it has none, as Rust says it. */
	textOf(path: string): Promise<Result<string, string>>;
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
	TranscriptNotCopied: ({ message }: { message: string }) => ({ message }),
});

const TranscribeFileError = defineErrors({
	/** No transcriber is set up, the settings could not be read, or the model or server failed. */
	FileNotTranscribed: ({ message }: { message: string }) => ({ message }),
});

/**
 * What a person runs from a screen, the pill, a shortcut or the palette:
 * by name alone, with no input. The palette lists exactly these.
 */
function windowActions(dictation: Dictation) {
	return {
		'toggle-recording': defineAction({
			description: 'Start a take, or stop the one under way',
			input: {},
			run: () => dictation.toggle(),
		}),
		'cancel-recording': defineAction({
			description:
				'Stop the take under way, or one still starting, and keep nothing',
			input: {},
			run: async () => Ok(await dictation.cancel()),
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
				if (!latest.text)
					return CopyLatestError.NothingToCopy({
						why: 'The latest recording has no text.',
					});
				const { error } = await copyText(latest.text);
				if (error !== null)
					return CopyLatestError.TranscriptNotCopied({
						message: error.message,
					});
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
			async run({ path }) {
				const { data, error } = await dictation.textOf(path);
				if (error !== null)
					return TranscribeFileError.FileNotTranscribed({ message: error });
				return Ok(data);
			},
		}),
	} satisfies Record<string, unknown> & { [K in WindowActionName]?: never };
}

/** Every action, window and outside, as `run` and the `whispering` command see them. */
export function createActions(dictation: Dictation) {
	return { ...windowActions(dictation), ...outsideActions(dictation) };
}
