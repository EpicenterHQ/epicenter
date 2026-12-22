import type { Handle } from '@sveltejs/kit/hooks';

export const handle: Handle = ({ event, resolve }) =>
	resolve(event, {
		transformPageChunk: ({ html }) => {
			let out = html.replace(
				' %app.htmlAttributes%',
				event.route.id === '/developers' ? ' class="dark"' : '',
			);
			if (import.meta.env.DEV) {
				out = out.replace(
					'</head>',
					'\t<script type="module" src="/@vite/client"></script>\n\t</head>',
				);
			}
			return out;
		},
	});
