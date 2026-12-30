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

const exchangeErrors = defineErrors({
	DestinationMismatch: () => ({
		message:
			'This copy belongs to another destination. Reconnect to the original server and space.',
	}),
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
});

export const documentErrors = {
	...openErrors,
	...storageErrors,
	...exchangeErrors,
	...maintenanceErrors,
};

export type OpenError = InferErrors<typeof openErrors> | StorageError;
export type StorageError = InferErrors<typeof storageErrors>;
export type ExchangeError = InferErrors<typeof exchangeErrors>;
