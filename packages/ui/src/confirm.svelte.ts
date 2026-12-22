/**
 * Asking first, for the one kind of action that cannot be undone, such as deleting files from disk.
 * Everything else deletes at once and offers Undo (`offerUndo`). The app mounts `ConfirmDialog` once;
 * a screen asks with one call and acts on the answer:
 *
 * ```ts
 * if (await confirm({ title: 'Delete 4 recordings from Today?', description: '…', confirm: 'Delete' })) remove(day);
 * ```
 */

export type Confirmation = {
	/** The question, naming what goes: `Delete 4 recordings from Today?` */
	title: string;
	/** What happens, in a sentence, such as where the files were kept. */
	description?: string;
	/** The confirm button's words: the verb, such as `Delete`. */
	confirm: string;
};

type Asking = Confirmation & { answer: (yes: boolean) => void };

let asking = $state.raw<Asking | undefined>();
// The last question stays available while the dialog fades out after it is answered.
let shown = $state.raw<Confirmation | undefined>();
let mounted = 0;

/** What the mounted `ConfirmDialog` reads and answers. */
export const confirmation = {
	/** The question being asked, or none. */
	get current() {
		return asking;
	},
	/** The most recent question, kept while the dialog closes. */
	get shown() {
		return shown;
	},
	/** `ConfirmDialog` counts itself while it is mounted; the returned function uncounts it. */
	mount() {
		mounted++;
		return () => {
			mounted--;
		};
	},
};

/**
 * Ask before an action that cannot be undone. Answers true once the person presses the confirm button,
 * which has focus, so Enter confirms; false on Cancel or Escape, or when another question replaces this one.
 * Throws when no `ConfirmDialog` is mounted, since nothing could answer.
 */
export function confirm(question: Confirmation): Promise<boolean> {
	if (mounted === 0)
		throw new Error(
			'confirm() needs a <ConfirmDialog /> mounted once in the app.',
		);
	asking?.answer(false);
	return new Promise((resolve) => {
		const current: Asking = {
			...question,
			answer(yes) {
				if (asking === current) asking = undefined;
				resolve(yes);
			},
		};
		shown = question;
		asking = current;
	});
}
