import { mount } from 'svelte';

import Gallery from './Gallery.svelte';
import './gallery.css';

// Inline previews inherit the parent URL. Keep hash navigation inside this document.
if (location.pathname === 'srcdoc' && location.protocol === 'about:') {
	const base = document.createElement('base');
	base.href = 'about:srcdoc';
	document.head.prepend(base);
}

mount(Gallery, { target: document.body });
