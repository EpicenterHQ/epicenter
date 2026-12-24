// Two independent renderers share one saved drawing. Only update bytes cross the SDK boundary.
import { local } from '@epicenter/browser';
import * as Y from '@y/y';
import { unwrap } from 'wellcrafted/result';

const canvas = document.querySelector('canvas')!;
const preview = document.createElement('canvas');
document.body.append(preview);
const board = unwrap(await local.yjs('board').open());
const scene = Y.createDocFromUpdateV2(board.state());
const mirror = Y.createDocFromUpdateV2(board.state());
function paint(target: HTMLCanvasElement, drawing: Y.Doc) {
	const context = target.getContext('2d')!;
	context.clearRect(0, 0, target.width, target.height);
	for (const [key] of drawing.get('dots', 'dots').attrEntries()) {
		const [x, y] = String(key).split(',').map(Number);
		context.fillRect(x!, y!, 4, 4);
	}
}
paint(canvas, scene);
paint(preview, mirror);
board.subscribe((update) => {
	Y.applyUpdateV2(mirror, update);
	paint(preview, mirror);
});
canvas.addEventListener('click', (event) => {
	const before = Y.encodeStateVector(scene);
	scene
		.get('dots', 'dots')
		.setAttr([event.offsetX, event.offsetY].join(','), true);
	unwrap(board.apply(Y.encodeStateAsUpdateV2(scene, before)));
	void board.whenSaved().then((result) => {
		unwrap(result);
		paint(canvas, scene);
		canvas.dataset.saved = 'true';
	});
});
canvas.dataset.ready = 'true';
