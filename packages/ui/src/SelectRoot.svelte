<script lang="ts">
	import { Select } from 'bits-ui';

	import { setSelectOpen } from './select-context.js';

	let {
		open = $bindable(false),
		value = $bindable(),
		...props
	}: Select.RootProps = $props();
	setSelectOpen(() => open);
</script>

<!-- Bits pairs the value and callback by type. Destructuring the binding loses that narrowing. -->
<Select.Root {...props} bind:open bind:value={value as never} />
