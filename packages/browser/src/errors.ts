import { defineErrors, type InferErrors } from 'wellcrafted/error';

const openErrors = defineErrors({
	InvalidDocumentName: () => ({ message: 'Invalid document name.' }),
	OpenFailed: (message: string) => ({ message }),
	DocumentBusy: (document: string) => ({
		document,
		message: document + ' is open elsewhere. Close it there and retry.',
	}),
});

const storageErrors = defineErrors({
	DocumentClosed: () => ({
		message: 'Document closed. Reopen it before editing.',
	}),
	StorageFailed: () => ({
		message: 'Local save failed. Keep a copy of your changes before closing.',
	}),
});

const keyErrors = defineErrors({
	InvalidRecordKey: () => ({ message: 'Invalid record key.' }),
});

const recordErrors = defineErrors({
	RecordExists: (key: string) => ({
		key,
		message: 'This key is already in use.',
	}),
	IncompleteRecord: (key: string) => ({
		key,
		message: 'Creating a record requires fields and body.',
	}),
	FilenameConflict: (key: string) => ({
		key,
		message: 'This filename is already in use.',
	}),
	InvalidFields: (key: string) => ({ key, message: 'Invalid fields.' }),
	InvalidMarkdown: (key: string) => ({
		key,
		message: 'Invalid Markdown change.',
	}),
});

const exchangeErrors = defineErrors({
	InvalidUpdate: (message: string) => ({ message }),
	Unacknowledged: () => ({
		message: 'Peer did not acknowledge the sent changes.',
	}),
});

const maintenanceErrors = defineErrors({
	ExportFailed: (message: string) => ({ message }),
	RemovalFailed: (message: string) => ({ message }),
	DiscoveryUnavailable: () => ({
		message: 'Document discovery is unavailable on this device.',
	}),
	RemovalPending: () => ({
		message:
			'Removal pending. Close other tabs before reopening this document.',
	}),
	BatchTooLarge: () => ({
		message:
			'Nothing copied. This would exceed 4 MiB including history. Copy fewer entries or shorten large ones.',
	}),
});

export const documentErrors = {
	...openErrors,
	...storageErrors,
	...keyErrors,
	...recordErrors,
	...exchangeErrors,
	...maintenanceErrors,
};

export type OpenError = InferErrors<typeof openErrors> | StorageError;
export type StorageError = InferErrors<typeof storageErrors>;
export type DeleteError = StorageError | InferErrors<typeof keyErrors>;
export type SetError = DeleteError | InferErrors<typeof recordErrors>;
export type ExchangeError = InferErrors<typeof exchangeErrors>;
