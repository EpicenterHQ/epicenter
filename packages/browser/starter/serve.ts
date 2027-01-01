import notebook from './index.html';

const server = Bun.serve({
	hostname: '127.0.0.1',
	port: 3000,
	routes: {
		'/': notebook,
		'/callback': () =>
			new Response(
				'<!doctype html><title>Connecting</title>Returning to your notebook…',
				{
					headers: { 'Content-Type': 'text/html; charset=utf-8' },
				},
			),
	},
});

console.log(`Notebook: ${server.url}`);
