import { isTauri } from '@tauri-apps/api/core';

import { createBrowserRecordings } from './recordings.browser.ts';
import { nativeRecordings } from './recordings.tauri.ts';

// One selection per window. Callers see recording operations, never a driver.
// Browser storage opens lazily: a native window must not create an OPFS library.
export const recordings = isTauri()
	? nativeRecordings
	: createBrowserRecordings();
