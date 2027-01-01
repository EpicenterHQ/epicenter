import { oauthClient, type Registration } from '@epicenter/core/oauth';
export type { Space, Model } from '@epicenter/core/oauth';

// The application's registered loopback callback must use this exact port.
// The caller decides how to present the authorization URL to a person.
type NativeRegistration = Registration & {
	port: number;
	present: (url: string) => void | Promise<void>;
};

export const { connect } = oauthClient<NativeRegistration>(
	({ port, present }) => {
		if (
			!Number.isInteger(port) ||
			port < 1024 ||
			port > 65535 ||
			typeof present !== 'function'
		)
			throw Error('Expected a registered loopback port and presenter');
		const origin = 'http://127.0.0.1:' + port;
		const redirect = origin + '/callback';
		let close = () => {};
		return {
			redirect,
			receive(url, signal) {
				return new Promise<URL | null>((resolve, reject) => {
					const server = Bun.serve({
						hostname: '127.0.0.1',
						port,
						fetch(request) {
							const incoming = new URL(request.url);
							if (
								request.method !== 'GET' ||
								incoming.origin + incoming.pathname !== redirect ||
								incoming.searchParams.get('state') !==
									new URL(url).searchParams.get('state')
							)
								return new Response(null, { status: 400 });
							resolve(incoming);
							return new Response('Return to the application to finish.', {
								headers: {
									'Content-Type': 'text/plain; charset=utf-8',
									'Cache-Control': 'no-store',
									'Referrer-Policy': 'no-referrer',
									Connection: 'close',
								},
							});
						},
					});
					const cancel = () => resolve(null);
					const timer = setTimeout(cancel, 600000);
					close = () => {
						clearTimeout(timer);
						signal.removeEventListener('abort', cancel);
						void server.stop();
						close = () => {};
					};
					if (signal.aborted) return cancel();
					signal.addEventListener('abort', cancel, { once: true });
					Promise.resolve(present(url)).catch(reject);
				});
			},
			close() {
				close();
			},
		};
	},
);
