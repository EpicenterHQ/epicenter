// An application owns its scene and Yjs instance. Only update bytes cross the SDK boundary.
import { local } from '@epicenter/browser';
import * as Y from '@y/y';
import { unwrap } from 'wellcrafted/result';

const canvas = document.querySelector('canvas')!;
const context = canvas.getContext('2d')!;
const board = unwrap(await local.yjs('board').open());
const scene = Y.createDocFromUpdateV2(board.state());
const dots = scene.get('dots', 'dots');
function paint() {
	for (const [x, y] of dots.attrEntries()) {
		context.fillRect(Number(x), Number(y), 4, 4);
	}
}
paint();
canvas.addEventListener('click', (event) => {
	const before = Y.encodeStateVector(scene);
	dots.setAttr(String(event.offsetX), event.offsetY);
	unwrap(board.apply(Y.encodeStateAsUpdateV2(scene, before)));
	void board.whenSaved().then((result) => {
		unwrap(result);
		paint();
		canvas.dataset.saved = 'true';
	});
});
canvas.dataset.ready = 'true';
