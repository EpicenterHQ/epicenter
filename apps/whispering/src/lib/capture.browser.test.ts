import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';

import type { NewRecording } from './library.browser.ts';

// Exercise the compiled runes just as dictation.test.ts does.
plugin({
	name: 'browser-capture',
	setup(build) {
		build.onLoad(
			{ filter: /capture\.browser\.svelte\.ts$/ },
			async ({ path }) => {
				const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(
					await Bun.file(path).text(),
				);
				return {
					contents: compileModule(js, { filename: path }).js.code,
					loader: 'js',
				};
			},
		);
	},
});
const { createCapture } = await import('./capture.browser.svelte.ts');

// A stop delivers its last chunk asynchronously, even after cancellation.
function setup() {
	const track = { stop: mock(), onended: null as (() => void) | null };
	const stream = { getTracks: () => [track] };
	const getUserMedia = mock(() => Promise.resolve(stream));
	const start = mock();
	class Recorder {
		static current: Recorder;
		static isTypeSupported = (type: string) => type === 'audio/webm';
		state = 'recording';
		last = new Blob(['last']);
		ondataavailable?: (event: { data: Blob }) => void;
		onstop?: () => void;
		onerror?: () => void;
		start() {
			Recorder.current = this;
			start();
		}
		stop() {
			this.state = 'inactive';
			queueMicrotask(() => {
				this.ondataavailable?.({ data: this.last });
				this.onstop?.();
			});
		}
	}
	Object.assign(navigator, { mediaDevices: { getUserMedia } });
	Object.assign(globalThis, { MediaRecorder: Recorder });
	const save = mock(async (_entry: NewRecording, _audio: Blob) => {});
	const capture = createCapture(save);
	async function listen() {
		capture.press({ kind: 'start' });
		expect(capture.microphone().kind).toBe('opening');
		await Promise.resolve();
		const mic = capture.microphone();
		if (mic.kind !== 'listening') throw new Error(capture.error());
		return { ...mic, recorder: Recorder.current };
	}
	return { capture, save, track, listen, start, getUserMedia };
}

afterEach(() => {
	Reflect.deleteProperty(navigator, 'mediaDevices');
	for (const key of ['MediaRecorder', 'AudioContext', 'document'])
		Reflect.deleteProperty(globalThis, key);
});

test('a failed save keeps the whole take, including its identity, through download and retry', async () => {
	const { capture, save, track, listen, getUserMedia } = setup();
	save.mockRejectedValueOnce(new Error('Disk full'));
	const { id, startedAt, recorder } = await listen();
	recorder.ondataavailable?.({ data: new Blob(['first']) });
	capture.press({ kind: 'stop', id });
	expect(track.stop).toHaveBeenCalledTimes(1);
	expect(capture.microphone().kind).toBe('closing');
	await Bun.sleep(0);
	expect(capture.pending()).toBe(true);
	expect(capture.error()).toContain('Disk full');
	capture.press({ kind: 'start' });
	expect(getUserMedia).toHaveBeenCalledTimes(1);

	const [entry, audio] = save.mock.calls[0]!;
	expect(entry.id).toBe(id);
	expect(entry.recordedAt).toBe(new Date(startedAt).toISOString());
	expect(entry.durationMs).toBeGreaterThanOrEqual(0);
	expect(audio.type).toBe('audio/webm');
	expect(await audio.text()).toBe('firstlast');
	const link = { click: mock(), download: '' };
	Object.assign(globalThis, { document: { createElement: () => link } });
	using url = spyOn(URL, 'createObjectURL').mockReturnValue('blob:take');
	capture.download();
	expect(url.mock.calls[0]?.[0]).toBe(audio);
	expect(link.download).toBe(id + '.webm');
	expect(link.click).toHaveBeenCalledTimes(1);

	capture.retry();
	capture.retry();
	expect(save).toHaveBeenCalledTimes(2);
	expect(save.mock.calls[1]?.[0]).toBe(entry);
	expect(save.mock.calls[1]?.[1]).toBe(audio);
	await Bun.sleep(0);
	expect(capture.pending()).toBe(false);
	expect(capture.error()).toBe('');
	expect(capture.microphone().kind).toBe('idle');
});

test('discard releases a failed take and old commands cannot stop its replacement', async () => {
	const { capture, save, listen, track } = setup();
	save.mockRejectedValueOnce(new Error('Disk full'));
	const first = await listen();
	capture.press({ kind: 'stop', id: first.id });
	await Bun.sleep(0);
	capture.discard();
	capture.retry();
	const next = await listen();
	capture.press({ kind: 'stop', id: first.id });
	expect(capture.microphone().kind).toBe('listening');
	capture.press({ kind: 'cancel', id: next.id });
	await Bun.sleep(0);
	expect(track.stop).toHaveBeenCalledTimes(2);
	expect(save).toHaveBeenCalledTimes(1);
	expect(capture.microphone().kind).toBe('idle');
});

for (const event of ['disconnect', 'error', 'stop']) {
	test(`unexpected ${event} saves the final audio and warns the user`, async () => {
		const { capture, listen, track, save } = setup();
		const { recorder } = await listen();
		if (event === 'disconnect') track.onended?.();
		if (event === 'error') recorder.onerror?.();
		if (event === 'stop') recorder.stop();
		await Bun.sleep(0);
		expect(track.stop).toHaveBeenCalledTimes(1);
		expect(save).toHaveBeenCalledTimes(1);
		expect(await save.mock.calls[0]?.[1].text()).toBe('last');
		expect(capture.error()).toContain('unexpectedly');
		expect(capture.microphone().kind).toBe('idle');
	});
}

test('an empty final chunk leaves no recording to save or retry', async () => {
	const { capture, listen, save, track } = setup();
	const { recorder, id } = await listen();
	recorder.last = new Blob();
	capture.press({ kind: 'stop', id });
	await Bun.sleep(0);
	expect(track.stop).toHaveBeenCalledTimes(1);
	expect(save).not.toHaveBeenCalled();
	expect(capture.pending()).toBe(false);
	expect(capture.error()).toContain('no audio');
	expect(capture.microphone().kind).toBe('idle');
});

test('failed recorder startup releases the microphone', async () => {
	const { capture, track, start } = setup();
	start.mockImplementation(() => {
		throw new Error('No encoder');
	});
	capture.press({ kind: 'start' });
	await Bun.sleep(0);
	expect(capture.error()).toContain('No encoder');
	expect(track.stop).toHaveBeenCalledTimes(1);
	expect(capture.microphone().kind).toBe('idle');
});

test('a stream granted after destroy is released without recording', async () => {
	const { capture, track, start } = setup();
	capture.press({ kind: 'start' });
	capture.destroy();
	await Bun.sleep(0);
	expect(track.stop).toHaveBeenCalledTimes(1);
	expect(start).not.toHaveBeenCalled();
});

test('the meter reads samples without playing them and closes on destroy', async () => {
	const { capture, track, listen, save } = setup();
	const close = mock();
	Object.assign(globalThis, {
		AudioContext: class {
			state = 'running';
			close = close;
			createMediaStreamSource = () => ({ connect() {} });
			createAnalyser = () => ({
				fftSize: 2,
				getFloatTimeDomainData: (data: Float32Array) => data.set([0.25, -0.25]),
			});
		},
	});
	await listen();
	await Bun.sleep(70);
	expect(capture.microphone()).toMatchObject({ level: 0.25, silent: false });
	capture.destroy();
	await Bun.sleep(0);
	expect(track.stop).toHaveBeenCalledTimes(1);
	expect(close).toHaveBeenCalledTimes(1);
	expect(save).not.toHaveBeenCalled();
});
