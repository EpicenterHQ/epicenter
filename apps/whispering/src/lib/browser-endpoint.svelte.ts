// Session-only. Reloading a shared browser must not silently reuse a destination.
export const browserEndpoint = $state({ url: '' });
