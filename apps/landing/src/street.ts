function el(selector: string) {
	const element = document.querySelector<HTMLElement>(selector);
	if (!element) throw new Error(`Missing street element ${selector}`);
	return element;
}
const night = el('#night'),
	street = el('.street'),
	reduced = matchMedia('(prefers-reduced-motion: reduce)'),
	lines = [...document.querySelectorAll<HTMLElement>('.lines span')];
const clamp = (x: number) => Math.max(0, Math.min(1, x)),
	smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));
let busy = false;
function paint() {
	busy = false;
	const y = scrollY,
		h = innerHeight,
		last = el('.end').offsetTop;
	const focus = h * (innerWidth < h * 1.1 ? 0.37 : 0.5);
	const boxes = lines.map((line) => ({
		line,
		box: line.getBoundingClientRect(),
	}));
	night.style.opacity = String(
		reduced.matches ? clamp(y / last) : smooth(y / last),
	);
	street.style.setProperty('--shade', String(smooth(y / (h * 0.65))));
	boxes.forEach(({ line, box: b }) => {
		const glow = reduced.matches
			? 0
			: smooth(
					1 - Math.abs(b.top + b.height * 0.52 - focus) / (b.height * 1.53),
				);
		line.style.color = `rgb(${240 + 15 * glow} ${238 - 27 * glow} ${231 - 83 * glow})`;
	});
}
function update() {
	if (!busy) {
		busy = true;
		requestAnimationFrame(paint);
	}
}
for (const name of ['scroll', 'resize', 'pageshow'])
	addEventListener(name, update, { passive: true });
void document.fonts.ready.then(update);
reduced.onchange = update;
paint();

const air = el('#air');
const motion = el('#motion');
function atmosphere(on: boolean) {
	motion.setAttribute('aria-pressed', String(on));
	motion.title = on ? 'Pause atmosphere' : 'Play atmosphere';
	air.hidden = !on;
}
motion.onclick = () => atmosphere(air.hidden === true);
reduced.addEventListener('change', () => atmosphere(!reduced.matches));
atmosphere(!reduced.matches);

// Generate the breeze and bell only after a visitor opts in.
const audio = el('#audio');
let ctx: AudioContext,
	master: GainNode,
	bellTimer: number,
	enabled = false;
function build() {
	ctx = new AudioContext();
	master = ctx.createGain();
	master.gain.value = 0;
	master.connect(ctx.destination);
	function wind(freq: number, level: number, pan: number, rate: number) {
		const src = ctx.createBufferSource(),
			buf = ctx.createBuffer(1, ctx.sampleRate * 9, ctx.sampleRate),
			samples = buf.getChannelData(0);
		for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
		src.buffer = buf;
		src.loop = true;
		const f = ctx.createBiquadFilter(),
			gain = ctx.createGain(),
			p = ctx.createStereoPanner(),
			wave = ctx.createOscillator(),
			mod = ctx.createGain();
		f.type = 'bandpass';
		f.frequency.value = freq;
		f.Q.value = 0.66;
		gain.gain.value = level;
		p.pan.value = pan;
		wave.frequency.value = rate;
		mod.gain.value = level * 0.32;
		wave.connect(mod).connect(gain.gain);
		wave.start();
		src.connect(f).connect(gain).connect(p).connect(master);
		src.start();
	}
	wind(135, 0.16, -0.35, 0.073);
	wind(380, 0.049, 0.45, 0.112);
	wind(1320, 0.016, -0.65, 0.083);
	wind(3400, 0.006, 0.68, 0.14);
}
function bell() {
	if (!enabled) return;
	const time = ctx.currentTime + 0.08;
	for (const [hz, amp, decay] of [
		[523, 0.018, 3.9],
		[1051, 0.007, 2.2],
		[1408, 0.004, 1.4],
		[2100, 0.0018, 0.6],
	] as const) {
		const o = ctx.createOscillator(),
			gain = ctx.createGain(),
			p = ctx.createStereoPanner();
		p.pan.value = 0.36;
		o.frequency.value = hz;
		gain.gain.setValueAtTime(0, time);
		gain.gain.linearRampToValueAtTime(amp, time + 0.038);
		gain.gain.exponentialRampToValueAtTime(0.00001, time + decay);
		o.connect(gain).connect(p).connect(master);
		o.start(time);
		o.stop(time + decay + 0.05);
	}
	bellTimer = window.setTimeout(bell, 43000);
}
let suspend: number;
function sound(on: boolean) {
	clearTimeout(bellTimer);
	clearTimeout(suspend);
	if (!ctx && on) build();
	enabled = on;
	audio.setAttribute('aria-pressed', String(on));
	const label = audio.querySelector('[data-state]');
	if (label) label.textContent = on ? 'on' : 'off';
	if (!ctx) return;
	if (on) {
		void ctx.resume();
		bellTimer = window.setTimeout(bell, 3600);
	}
	const time = ctx.currentTime;
	master.gain.cancelScheduledValues(time);
	master.gain.setTargetAtTime(on ? 0.82 : 0, time, on ? 0.6 : 0.045);
	if (!on) suspend = window.setTimeout(() => void ctx.suspend(), 320);
}
audio.onclick = () => sound(!enabled);
document.addEventListener('visibilitychange', () => {
	if (document.hidden) sound(false);
});
addEventListener('pagehide', () => sound(false));

el('#soundboard').hidden = false;
if (!window.AudioContext) audio.hidden = true;
