import { defineErrors } from 'wellcrafted/error';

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
		message: 'Document discovery is unavailable in this browser.',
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
