import { oauthClient, type Registration } from '@epicenter/core/oauth';
export type { Space, Model } from '@epicenter/core/oauth';

// Open synchronously inside the click handler. The issuer never receives an opener message.
export const { connect } = oauthClient<Registration>((_, issuer) => {
	if (globalThis.location?.protocol !== 'https:' || location.origin === issuer)
		throw Error('Invalid application origin');
	const popup = window.open(
		'about:blank',
		'_blank',
		'popup,width=480,height=680',
	);
	if (!popup) return null;
	const redirect = location.origin + '/callback';
	return {
		redirect,
		receive(url, signal) {
			popup.location.replace(url);
			return new Promise<URL | null>((resolve, reject) => {
				function finish(result: URL | null) {
					clearInterval(timer);
					signal.removeEventListener('abort', cancel);
					resolve(result);
				}
				const cancel = () => finish(null);
				const until = Date.now() + 600000;
				const timer = setInterval(() => {
					if (popup.closed || Date.now() >= until) return cancel();
					let href: string;
					try {
						href = popup.location.href;
					} catch {
						return;
					}
					if (href === 'about:blank') return;
					try {
						finish(new URL(href));
					} catch (error) {
						reject(error);
						cancel();
					}
				}, 100);
				signal.addEventListener('abort', cancel, { once: true });
				if (signal.aborted) cancel();
			});
		},
		close() {
			if (!popup.closed) popup.close();
		},
	};
});
