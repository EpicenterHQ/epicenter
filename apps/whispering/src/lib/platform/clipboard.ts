import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { defineErrors, extractErrorMessage } from 'wellcrafted/error';
import { tryAsync } from 'wellcrafted/result';

const ClipboardError = defineErrors({
	ClipboardNotWritten: ({ cause }: { cause: unknown }) => ({
		message: extractErrorMessage(cause),
	}),
});

export function copyText(text: string) {
	return tryAsync({
		try: () => writeText(text),
		catch: (cause) => ClipboardError.ClipboardNotWritten({ cause }),
	});
}
