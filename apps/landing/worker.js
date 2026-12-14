// Only the two front doors and crawler files vary by hostname. Asset requests
// go straight to Cloudflare, including /developers/ on review builds.
export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		if (url.hostname === 'epicenter.md') {
			if (url.pathname === '/') url.pathname = '/developers/';
			else if (
				url.pathname === '/robots.txt' ||
				url.pathname === '/sitemap.xml'
			) {
				url.pathname = `/developers${url.pathname}`;
			} else if (
				url.pathname === '/developers/' ||
				url.pathname === '/developers'
			) {
				return Response.redirect(`https://epicenter.md/${url.search}`, 302);
			} else if (url.pathname.startsWith('/whispering/')) {
				url.hostname = 'epicenter.so';
				return Response.redirect(url, 301);
			}
		}
		if (url.pathname === '/whispering/latest.json') {
			const feed = await env.ASSETS.fetch(request);
			// Tauri treats 204 as no update before the first release or after a withdrawal.
			return feed.status === 404
				? new Response(null, {
						status: 204,
						headers: { 'Cache-Control': 'no-store' },
					})
				: feed;
		}
		return env.ASSETS.fetch(new Request(url, request));
	},
};
