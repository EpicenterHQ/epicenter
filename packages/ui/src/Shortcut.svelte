<script lang="ts">
	import { formatShortcut } from './keyboard.js';

	let { keys }: { keys: string } = $props();
</script>

<kbd aria-hidden="true">{formatShortcut(keys)}</kbd>
