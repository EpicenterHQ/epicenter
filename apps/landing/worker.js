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
		return env.ASSETS.fetch(new Request(url, request));
	},
};
