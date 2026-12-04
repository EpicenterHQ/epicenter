/** Tauri sends a command's serialized error object, or a string for an IPC failure. */
export function isCommandError<
	TError extends { name: string; message: string },
>(cause: unknown): cause is TError {
	return (
		typeof cause === 'object' &&
		cause !== null &&
		'name' in cause &&
		'message' in cause
	);
}
