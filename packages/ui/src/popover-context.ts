import { createContext } from 'svelte';

export const [getPopoverOpen, setPopoverOpen] = createContext<() => boolean>();
