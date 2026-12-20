// The file viewer gives previews an opaque origin. Install before UI modules load.
for (const key of ['localStorage', 'sessionStorage']) {
	try {
		void window[key].length;
	} catch {
		const data = new Map();
		const value = {
			get length() {
				return data.size;
			},
			getItem: (name) => data.get(name) ?? null,
			setItem: (name, item) => {
				data.set(name, String(item));
			},
			removeItem: (name) => {
				data.delete(name);
			},
			clear: () => data.clear(),
			key: (index) => [...data.keys()][index] ?? null,
		};
		Object.defineProperty(window, key, { value });
	}
}
