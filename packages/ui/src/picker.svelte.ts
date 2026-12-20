/** Keep keyboard selection on a stable result ID while focus stays in the search field.
 * A refresh must never redirect Enter to the new occupant of a row. */
export function createPicker<T extends { id: string }>({
	results,
	onselect,
	preselect,
}: {
	results: (query: string) => readonly T[];
	onselect: (item: T) => void;
	preselect?: (first: T, query: string) => boolean;
}) {
	let query = $state('');
	let selected = $state<string>();
	const shown = $derived(results(query));
	const index = $derived(shown.findIndex((item) => item.id === selected));

	function search(text: string) {
		query = text;
		const first = shown[0];
		selected =
			first && preselect?.(first, text) !== false ? first.id : undefined;
	}

	function step(delta: number) {
		const size = shown.length;
		if (!size) return;
		const from = index === -1 && delta < 0 ? 0 : index;
		selected = shown[(from + delta + size) % size]?.id;
	}

	function onkeydown(event: KeyboardEvent) {
		if (
			event.isComposing ||
			event.keyCode === 229 ||
			event.altKey ||
			event.metaKey
		)
			return;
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
			if (item && !event.repeat) onselect(item);
		}
	}

	return {
		get query() {
			return query;
		},
		set query(text: string) {
			search(text);
		},
		get shown() {
			return shown;
		},
		get cursor() {
			return shown[index]?.id;
		},
		set cursor(id: string | undefined) {
			selected = id;
		},
		onkeydown,
	};
}
