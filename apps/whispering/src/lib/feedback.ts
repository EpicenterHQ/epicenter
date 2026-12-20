import { toast } from 'svelte-sonner';

/** Report a failed request. A recording's own outcome stays on its row. */
export function toastOnError(
	{ error }: { error: { message: string } | null },
	title: string,
) {
	if (error) toast.error(title, { description: error.message });
}

/** Copy saved words on request. Rust handles delivery at the end of dictation. */
export async function copyText(text: string, what = 'Transcript') {
	try {
		await navigator.clipboard.writeText(text);
		toast.success(`${what} copied`);
	} catch (error) {
		toast.error('Could not copy', { description: String(error) });
	}
}
