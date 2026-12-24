// One app-owned scene drives both canvases. No connection is needed to draw.
import { type Exchange, local, sync } from '@epicenter/browser';
import * as Y from '@y/y';
import { unwrap } from 'wellcrafted/result';

const canvas = document.querySelector('canvas')!;
const preview = document.createElement('canvas');
document.body.append(preview);
const board = unwrap(await local.yjs('board').open());
const scene = Y.createDocFromUpdateV2(board.state());
const dots = scene.get('dots', 'dots');

function paint() {
	for (const target of [canvas, preview]) {
		const context = target.getContext('2d')!;
		context.clearRect(0, 0, target.width, target.height);
		for (const [key] of dots.attrEntries()) {
			const [x, y] = String(key).split(',').map(Number);
			context.fillRect(x!, y!, 4, 4);
		}
	}
}
paint();
scene.on('updateV2', (bytes, origin) => {
	if (origin !== board) unwrap(board.apply(bytes));
	paint();
});
board.subscribe((bytes) => Y.applyUpdateV2(scene, bytes, board));
canvas.addEventListener('click', (event) => {
	dots.setAttr([event.offsetX, event.offsetY].join(','), true);
	void board.whenSaved().then((result) => {
		unwrap(result);
		canvas.dataset.saved = 'true';
	});
});
canvas.dataset.ready = 'true';

export async function exchangeDrawing(peer: Exchange) {
	unwrap(await sync(board, peer));
}
