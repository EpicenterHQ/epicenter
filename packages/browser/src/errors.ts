import { defineErrors, type InferErrors } from 'wellcrafted/error';

export const documentErrors = defineErrors({
	InvalidDocumentName: () => ({ message: 'Invalid document name.' }),
	InvalidRecordKey: () => ({ message: 'Invalid record key.' }),
	RecordExists: (key: string) => ({
		key,
		message: 'This key is already in use.',
	}),
	FilenameConflict: (key: string) => ({
		key,
		message: 'This filename is already in use.',
	}),
	IncompleteRecord: (key: string) => ({
		key,
		message: 'Creating a record requires fields and body.',
	}),
	InvalidFields: (key: string) => ({ key, message: 'Invalid fields.' }),
	InvalidMarkdown: (key: string) => ({
		key,
		message: 'Invalid Markdown change.',
	}),
	OpenFailed: (message: string) => ({ message }),
	ExportFailed: (message: string) => ({ message }),
	RemovalFailed: (message: string) => ({ message }),
	StorageFailed: () => ({
		message: 'Local save failed. Copy your text before leaving.',
	}),
	StorageBusy: (message: string) => ({ message }),
	DiscoveryUnavailable: () => ({
		message: 'Document discovery is unavailable on this device.',
	}),
	RemovalPending: () => ({
		message:
			'Removal pending. Close other tabs before reopening this document.',
	}),
	BatchTooLarge: () => ({
		message:
			'Nothing copied. This would exceed 512 KiB including history. Copy fewer entries or shorten large ones.',
	}),
	Unacknowledged: () => ({
		message: 'Peer did not acknowledge the sent changes.',
	}),
	InvalidUpdate: (message: string) => ({ message }),
});

// One Err containing a discriminated union lets Wellcrafted's unwrap infer
// all failures without losing the specific fields of any variant.
type Failure<K extends keyof typeof documentErrors> = InferErrors<
	Pick<typeof documentErrors, K>
>;
export type OpenError = Failure<
	'InvalidDocumentName' | 'OpenFailed' | 'StorageBusy'
>;
export type DeleteError = Failure<'InvalidRecordKey' | 'StorageFailed'>;
export type SetError =
	| DeleteError
	| Failure<
			| 'IncompleteRecord'
			| 'FilenameConflict'
			| 'InvalidFields'
			| 'InvalidMarkdown'
			| 'RecordExists'
	  >;
