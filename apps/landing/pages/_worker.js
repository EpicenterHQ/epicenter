export default {
	async fetch(request, env) {
		const page = await env.ASSETS.fetch(new URL('/404', request.url));
		return new Response(request.method === 'HEAD' ? null : page.body, {
			status: 404,
			headers: {
				'Cache-Control': 'no-store',
				'Content-Type': 'text/html; charset=utf-8',
			},
		});
	},
};
