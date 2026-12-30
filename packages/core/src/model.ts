import type { TObject } from 'typebox';
import { Value } from 'typebox/value';
import { defineErrors, type InferErrors } from 'wellcrafted/error';
import { Ok, type Result } from 'wellcrafted/result';

export type Message = {
	readonly role: 'user' | 'assistant';
	readonly content: string;
};

export type Question = {
	instructions: string;
	messages: readonly Message[];
	signal: AbortSignal;
	/** Guide generation when a caller needs to parse the response itself. */
	schema?: Pick<TObject, 'type' | 'properties'>;
	/** A preview of the next piece of text. Only a successful return is a complete answer. */
	onDelta?: (piece: string) => void;
};

// Keep reason for existing callers that prefix the provider's name.
function problem(reason: string) {
	return () => ({ reason, message: reason });
}

export const modelErrors = defineErrors({
	NeedsConnection: problem('needs to reconnect'),
	AccessDenied: problem('does not allow this request'),
	DailyLimitReached: problem('reached the daily limit'),
	NoSpeech: problem('could not detect speech'),
	InputTooLarge: problem('received too much input'),
	RequestFailed: problem('could not complete the request'),
	IncompleteReply: problem('returned an incomplete reply'),
	Interrupted: problem('did not finish. The attempt may have counted'),
});

const jsonErrors = defineErrors({
	InvalidJson: problem('answered with invalid JSON'),
	UnexpectedShape: problem('answered in an unexpected shape'),
});

export type Reply<T> = Promise<Result<T, InferErrors<typeof modelErrors>>>;

/** Each provider supplies one call that returns only completed text. */
export function modelMethods(send: (question: Question) => Reply<string>) {
	function text(prompt: string): Reply<string>;
	function text(question: Question): Reply<string>;
	function text(input: string | Question) {
		return send(
			typeof input === 'string'
				? {
						instructions: '',
						messages: [{ role: 'user', content: input }],
						signal: AbortSignal.timeout(65000),
					}
				: input,
		);
	}
	/** Check the complete answer against the same TypeBox object that infers its type. */
	async function json<S extends TObject>(question: Question & { schema: S }) {
		const answer = await text(question);
		if (answer.error !== null) return answer;
		let parsed: unknown;
		try {
			parsed = JSON.parse(answer.data);
		} catch {
			return jsonErrors.InvalidJson();
		}
		return Value.Check<S>(question.schema, parsed)
			? Ok(parsed)
			: jsonErrors.UnexpectedShape();
	}

	return { text, json };
}
