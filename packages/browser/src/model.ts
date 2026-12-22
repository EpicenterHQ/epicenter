import type { Static, TObject } from 'typebox';
import { Value } from 'typebox/value';
import { Err, Ok, type Result } from 'wellcrafted/result';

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

export type Reply<T> = Promise<Result<T, { reason: string }>>;

export type TextModel = {
	provider: string;
	text: (question: Question) => Reply<string>;
};

export type JsonModel = {
	provider: string;
	json: <S extends TObject>(
		question: Question & { schema: S },
	) => Reply<Static<S>>;
};

/** Each provider supplies one call that returns only completed text. */
export function modelMethods(text: TextModel['text']) {
	/** Check the complete answer against the same TypeBox object that infers its type. */
	async function json<S extends TObject>(
		question: Question & { schema: S },
	): Reply<Static<S>> {
		const answer = await text(question);
		if (answer.error !== null) return answer;
		let parsed: unknown;
		try {
			parsed = JSON.parse(answer.data);
		} catch {
			return Err({ reason: 'answered with invalid JSON' });
		}
		return Value.Check(question.schema, parsed)
			? Ok(parsed)
			: Err({ reason: 'answered in an unexpected shape' });
	}

	return { text, json };
}
