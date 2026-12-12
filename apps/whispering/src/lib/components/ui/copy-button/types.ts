import type { ButtonProps, ButtonVariant } from '@epicenter/ui';
import type { Snippet } from 'svelte';
import type { UseClipboard } from '../hooks/use-clipboard.svelte.js';

export type CopyFn = (text: string) => Promise<void>;

export type CopyButtonPropsWithoutHTML = {
	ref?: HTMLElement | null;
	text: string;
	icon?: Snippet<[]>;
	animationDuration?: number;
	onCopy?: (status: UseClipboard['status']) => void;
	/** Custom copy function for cross-platform support. Defaults to navigator.clipboard.writeText. */
	copyFn?: CopyFn;
	variant?: ButtonVariant;
	children?: Snippet<[]>;
};

export type CopyButtonProps = CopyButtonPropsWithoutHTML &
	Omit<ButtonProps, 'children' | 'href' | 'ref' | 'variant'>;
