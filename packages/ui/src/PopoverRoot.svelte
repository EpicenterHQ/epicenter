<script lang="ts">
	import { Popover } from 'bits-ui';

	import { setPopoverOpen } from './popover-context.js';

	let { open = $bindable(false), ...props }: Popover.RootProps = $props();
	setPopoverOpen(() => open);
</script>

<Popover.Root bind:open {...props} />
