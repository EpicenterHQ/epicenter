/** Filter a changing list while the keyboard stays in the search field.
 * Each item has a stable ID. A refresh must never redirect Enter to the
 * new occupant of an index, even if the old match falls outside the limit. */
export function createPicker<T extends { id: string; searchText: string }>(options: {
	items: () => readonly T[];
	onselect: (item: T) => void;
	limit?: number;
}) {
	let query = $state('');
	let selected = $state<string>();
	const shown = $derived.by(() => {
		const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
		const results: T[] = [];
		for (const item of options.items()) {
			if (results.length >= (options.limit ?? Infinity)) break;
			if (words.length) {
				const text = item.searchText.toLowerCase();
				if (!words.every(word => text.includes(word))) continue;
			}
			results.push(item);
		}
		return results;
	});
	const index = $derived(shown.findIndex(item => item.id === selected));

	function search(text: string) {
		query = text;
		selected = shown[0]?.id;
	}

	function step(delta: number) {
		const size = shown.length;
		if (!size) return;
		const from = index === -1 && delta < 0 ? 0 : index;
		selected = shown[(from + delta + size) % size]?.id;
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey) return;
		const key = event.ctrlKey ? 'ctrl+' + event.key.toLowerCase() : event.key;
		if (key === 'ArrowDown' || key === 'ctrl+n') {
			event.preventDefault();
			step(1);
		} else if (key === 'ArrowUp' || key === 'ctrl+p') {
			event.preventDefault();
			step(-1);
		} else if (key === 'Enter') {
			event.preventDefault();
			const item = shown[index];
			if (item && !event.repeat) options.onselect(item);
		}
	}

	return {
		get query() { return query; },
		set query(text: string) { search(text); },
		get shown() { return shown; },
		get cursor() { return shown[index]?.id; },
		set cursor(id: string | undefined) { selected = id; },
		onkeydown,
	};
}
