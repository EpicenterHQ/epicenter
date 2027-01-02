// Bound bytes actually read, including chunked bodies without Content-Length.
export async function readJson(
	request: Request,
	signal: AbortSignal,
	limit: number,
) {
	const reader = request.body?.getReader();
	if (!reader) return null;
	const cancel = () => {
		void reader.cancel().catch(() => {});
	};
	signal.addEventListener('abort', cancel, { once: true });
	let bytes = 0;
	let text = '';
	const decoder = new TextDecoder('utf-8', { fatal: true });
	try {
		while (true) {
			signal.throwIfAborted();
			const chunk = await reader.read();
			if (chunk.done) break;
			bytes += chunk.value.byteLength;
			if (bytes > limit) return tooLarge;
			text += decoder.decode(chunk.value, { stream: true });
		}
		return JSON.parse(text + decoder.decode()) as unknown;
	} catch {
		return null;
	} finally {
		signal.removeEventListener('abort', cancel);
		cancel();
	}
}
export const tooLarge = Symbol('oversize');
