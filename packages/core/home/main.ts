import { mount } from 'svelte';

import Home from './Home.svelte';
import './style.css';

const system = matchMedia('(prefers-color-scheme: dark)');
const theme = () =>
	document.documentElement.classList.toggle('dark', system.matches);
system.addEventListener('change', theme);
theme();
mount(Home, { target: document.body });
