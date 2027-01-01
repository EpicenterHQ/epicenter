import { timeId } from '@epicenter/core/browser';
import { messageOf } from 'wellcrafted/error';

import type { Microphone, WindowPress } from './bindings.gen.ts';
import type { Entry } from './recordings.browser.ts';

type Take = { entry: Entry; audio: Blob; warning: string };

export function createCapture(
	save: (entry: Entry, audio: Blob) => Promise<void>,
) {
	let mic = $state.raw<Microphone>({ kind: 'idle' });
	let pending = $state.raw<Take>();
	let error = $state('');
	let destroyed = false;
	let finish: ((action: 'stop' | 'cancel') => void) | undefined;

	async function persist(take: Take) {
		mic = { kind: 'closing' };
		pending = undefined;
		error = take.warning;
		try {
			await save(take.entry, take.audio);
		} catch (cause) {
			// The library recognizes the same Blob if only the row needs retrying.
			pending = take;
			error =
				take.warning + 'Could not save the recording. ' + messageOf(cause);
		}
		mic = { kind: 'idle' };
	}

	async function start() {
		error = '';
		mic = { kind: 'opening' };
		let tracks: MediaStreamTrack[] = [];
		function release() {
			for (const track of tracks) {
				track.onended = null;
				track.stop();
			}
		}
		try {
			if (!globalThis.MediaRecorder?.isTypeSupported('audio/webm'))
				throw new Error('This browser cannot record WebM audio.');
			if (!navigator.mediaDevices?.getUserMedia)
				throw new Error('Microphone access requires HTTPS or localhost.');
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			tracks = stream.getTracks();
			if (destroyed) return release();

			const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
			const chunks: Blob[] = [];
			const started = new Date();
			const id = timeId(started);
			const clock = performance.now();
			let durationMs = 0;
			let warning = '';

			recorder.start();
			mic = {
				kind: 'listening',
				id,
				startedAt: started.getTime(),
				level: 0,
				silent: false,
			};
			const unmeter = meter(stream, (level, silent) => {
				if (mic.kind === 'listening' && mic.id === id)
					mic = { ...mic, level, silent };
			});

			// A disconnect can reach us through the track, the recorder, or both.
			// Release the hardware once, but wait for the final chunk before saving.
			function end(action: 'stop' | 'cancel' | 'interrupted') {
				if (finish !== end) return;
				finish = undefined;
				durationMs = Math.round(performance.now() - clock);
				mic = action === 'cancel' ? { kind: 'idle' } : { kind: 'closing' };
				if (action === 'cancel') recorder.onstop = null;
				if (action === 'interrupted')
					warning = 'The microphone stopped unexpectedly. ';
				try {
					if (recorder.state !== 'inactive') recorder.stop();
				} finally {
					release();
					unmeter?.();
				}
			}
			finish = end;
			recorder.onerror = () => end('interrupted');
			for (const track of tracks) track.onended = () => end('interrupted');
			recorder.ondataavailable = ({ data }) => {
				if (data.size) chunks.push(data);
			};
			recorder.onstop = () => {
				recorder.onstop = null;
				if (destroyed) return;
				end('interrupted');
				if (!chunks.length) {
					error = warning + 'The microphone produced no audio.';
					mic = { kind: 'idle' };
					return;
				}
				void persist({
					entry: {
						id,
						recordedAt: started.toISOString(),
						durationMs,
						transcript: null,
						originalTranscript: null,
					},
					audio: new Blob(chunks, { type: 'audio/webm' }),
					warning,
				});
			};
		} catch (cause) {
			release();
			error = 'Could not start recording. ' + messageOf(cause);
			mic = { kind: 'idle' };
		}
	}

	return {
		microphone: () => mic,
		error: () => error,
		pending: () => !!pending,
		press(intent: WindowPress) {
			if (destroyed || pending) return;
			if (intent.kind === 'start') {
				if (mic.kind === 'idle') void start();
			} else if (mic.kind === 'listening' && mic.id === intent.id) {
				finish?.(intent.kind);
			}
		},
		retry() {
			if (pending && !destroyed) void persist(pending);
		},
		discard() {
			if (!pending) return;
			pending = undefined;
			error = '';
		},
		download() {
			if (!pending) return;
			const link = document.createElement('a');
			link.href = URL.createObjectURL(pending.audio);
			link.download = pending.entry.id + '.webm';
			link.click();
			setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
		},
		destroy() {
			destroyed = true;
			finish?.('cancel');
			mic = { kind: 'idle' };
		},
	};
}

// Match the native RMS meter and silence warning. Web Audio is optional.
function meter(
	stream: MediaStream,
	update: (level: number, silent: boolean) => void,
) {
	let context: AudioContext | undefined;
	try {
		const audio = new AudioContext();
		context = audio;
		const analyser = audio.createAnalyser();
		audio.createMediaStreamSource(stream).connect(analyser);
		const samples = new Float32Array(analyser.fftSize);
		let heard = performance.now();
		if (audio.state === 'suspended') void audio.resume().catch(() => {});
		const timer = setInterval(() => {
			if (audio.state !== 'running') return;
			analyser.getFloatTimeDomainData(samples);
			let sum = 0;
			for (const sample of samples) sum += sample * sample;
			const level = Math.min(1, Math.sqrt(sum / samples.length));
			const now = performance.now();
			if (level > 0.0005) heard = now;
			update(level, now - heard > 3000);
		}, 50);
		return () => {
			clearInterval(timer);
			void audio.close();
		};
	} catch {
		void context?.close();
	}
}
