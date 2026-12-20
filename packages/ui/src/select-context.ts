import { createContext } from 'svelte';

export const [getSelectOpen, setSelectOpen] = createContext<() => boolean>();
