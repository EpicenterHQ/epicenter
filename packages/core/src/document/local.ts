import { Ok, type Result } from 'wellcrafted/result';

import {
	documentErrors,
	type StorageError,
	type ExchangeError,
	type OpenError,
} from './errors.js';
import { validName } from './pool.js';

import type { JsonValue } from '../json.js';
export type Destination = { readonly server: string; readonly id: string };

// Null is written once, when the store is born. Missing metadata fails closed.
// Unmanaged peers may exchange with each other, but never with a space-bound copy.
export function claimDestination(
	prior: unknown,
	target: Destination | undefined,
	action: 'claim' | 'check',
	save: (binding: Destination | 'local') => void,
) {
	if (prior === null && action === 'claim') {
		save(target ?? 'local');
		return Ok(undefined);
	}
	if (!target && prior === 'local') return Ok(undefined);
	if (
		target &&
		prior &&
		typeof prior === 'object' &&
		'server' in prior &&
		prior.server === target.server &&
		'id' in prior &&
		prior.id === target.id
	)
		return Ok(undefined);
	return documentErrors.DestinationMismatch();
}

export function checkName(name: string) {
	if (!validName(name)) throw Error('Invalid document name.');
}

export type SaveState =
	| { status: 'saved' }
	| { status: 'saving' }
	| {
			status: 'failed';
			error: StorageError;
	  };

// Public contracts deliberately have no dependency on a replica implementation.
type Edit = Result<void, StorageError | ExchangeError>;
type Save = Promise<Result<void, StorageError>>;
type Fields = Record<string, JsonValue>;
type Row = { fields: Fields; body: string };
type TextEditor = {
	read(): string;
	insert(index: number, text: string): Edit;
	replace(
		expected: string,
		next: string | readonly { from: number; to: number; insert: string }[],
	): Edit;
};
export type DocumentReference = Readonly<{
	name: string;
	open(): Promise<Result<DocumentHandle, OpenError>>;
}>;
export type DocumentHandle = {
	readonly name: string;
	readonly signal: AbortSignal;
	readonly storageFailed: boolean;
	readonly saveState: SaveState;
	encodedSize(): number;
	whenSaved(): Save;
	retrySave(): Save;
	close(): Save;
	[Symbol.asyncDispose](): Promise<void>;
	subscribe(listener: () => void): () => void;
	onSaveStateChange(listener: (state: SaveState) => void): () => void;
	collection(name: string): {
		get(id: string): Row | undefined;
		entries(): (readonly [string, Row])[];
		set(id: string, fields: Fields): Edit;
		patch(id: string, fields: Fields): Edit;
		delete(id: string): Edit;
		text(id: string): TextEditor;
	};
	text(root: string): TextEditor;
	map(root: string): {
		get(key: string): JsonValue | undefined;
		entries(): [string, JsonValue][];
		set(key: string, value: JsonValue): Edit;
		delete(key: string): Edit;
	};
};
