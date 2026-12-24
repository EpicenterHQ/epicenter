// A labeled rectangle board. Only the SDK knows about Yjs.
import { type Exchange, local, sync } from '@epicenter/browser';
import { unwrap } from 'wellcrafted/result';

const canvas = document.querySelector('canvas')!;
const preview = document.createElement('canvas');
const caption = document.createElement('input');
caption.placeholder = 'Caption';
const color = document.createElement('input');
color.type = 'color';
document.body.append(preview, caption, color);
const board = unwrap(await local.document('board').open());
const shapes = board.collection('shapes');

function paint() {
	const rows = shapes.entries();
	for (const target of [canvas, preview]) {
		const context = target.getContext('2d')!;
		context.clearRect(0, 0, target.width, target.height);
		for (const [, { fields, body }] of rows) {
			const { x, y, width, height, fill } = fields;
			if (
				typeof x !== 'number' ||
				typeof y !== 'number' ||
				typeof width !== 'number' ||
				typeof height !== 'number' ||
				typeof fill !== 'string'
			)
				continue;
			context.fillStyle = fill;
			context.fillRect(x, y, width, height);
			context.fillText(body, x, y + height + 12);
		}
	}
}
paint();
board.subscribe(paint);
canvas.addEventListener(
	'click',
	(event) => {
		delete canvas.dataset.saved;
		const id = crypto.randomUUID();
		unwrap(
			shapes.set(id, {
				x: event.offsetX,
				y: event.offsetY,
				width: 28,
				height: 14,
				fill: color.value,
			}),
		);
		if (caption.value) unwrap(shapes.text(id).insert(0, caption.value));
		void board.whenSaved().then((result) => {
			unwrap(result);
			canvas.dataset.saved = 'true';
		});
	},
	{ signal: board.signal },
);
canvas.dataset.ready = 'true';

export async function exchangeDrawing(peer: Exchange) {
	unwrap(await sync(board, peer));
}
