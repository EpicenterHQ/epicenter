<script lang="ts">
	import { Dialog } from 'bits-ui';
	import type { KeyBindingsInput } from './keyboard.js';
	import { setDialog } from './dialog-context.js';

	let { open = $bindable(false), onOpenChange, shortcuts, children }: Pick<Dialog.RootProps, 'open' | 'onOpenChange' | 'children'> & {
		shortcuts?: KeyBindingsInput;
	} = $props();

	setDialog({
		isOpen: () => open,
		close() {
			if (!open) return;
			open = false;
			onOpenChange?.(false);
		},
		shortcuts: () => shortcuts,
	});
</script>

<Dialog.Root bind:open {onOpenChange}>{@render children?.()}</Dialog.Root>
