// One SDK-owned document drives both canvases. No connection is needed to draw.
import { type Exchange, local, sync } from '@epicenter/browser';
import { unwrap } from 'wellcrafted/result';

const canvas = document.querySelector('canvas')!;
const preview = document.createElement('canvas');
document.body.append(preview);
const board = unwrap(await local.yjs('board').open());
const dots = board.map('dots');

function paint() {
	const points = dots.entries();
	for (const target of [canvas, preview]) {
		const context = target.getContext('2d')!;
		context.clearRect(0, 0, target.width, target.height);
		for (const [key] of points) {
			const [x, y] = key.split(',').map(Number);
			context.fillRect(x!, y!, 4, 4);
		}
	}
}
paint();
board.subscribe(paint);
canvas.addEventListener('click', (event) => {
	unwrap(dots.set([event.offsetX, event.offsetY].join(','), true));
	void board.whenSaved().then((result) => {
		unwrap(result);
		canvas.dataset.saved = 'true';
	});
});
canvas.dataset.ready = 'true';

export async function exchangeDrawing(peer: Exchange) {
	unwrap(await sync(board, peer));
}
