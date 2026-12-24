// File exports require a safe filename stem. Collection IDs are unrestricted by paths.
export function validKey(key: unknown): key is string {
	return (
		typeof key === 'string' &&
		key.length > 0 &&
		key.trim() === key &&
		!key.startsWith('.') &&
		!/[\\/\p{Cc}\p{Cs}]/u.test(key) &&
		new TextEncoder().encode(key).length <= 240
	);
}

// Compare names without changing the actual key, filename or display text.
export function nameSlot(key: string) {
	return key.normalize('NFC').toLowerCase().normalize('NFC');
}
