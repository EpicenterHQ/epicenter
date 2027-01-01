<script lang="ts">
	import { timeId } from '@epicenter/core/browser';
	import {
		Button,
		confirm,
		ConfirmDialog,
		Input,
		List,
		Row,
		Textarea,
	} from '@epicenter/ui';
	import { onDestroy, onMount } from 'svelte';
	import { messageOf } from 'wellcrafted/error';

	import { transcribe } from './browser-preferences.ts';
	import BrowserPreferences from './BrowserPreferences.svelte';
	import { type Entry, openRecordings } from './recordings.browser.ts';

	let library: Awaited<ReturnType<typeof openRecordings>>;
	let recorder = $state<MediaRecorder>();
	let pending = $state<{ entry: Entry; audio: Blob }>();
	let busy = $state(true);
	let error = $state('');
	let endpoint = $state('');
	let search = $state('');
	let rows = $state<Entry[]>([]);
	let selected = $state<Entry>();
	let draft = $state('');
	let dirty = $derived(draft !== (selected?.transcript ?? ''));
	let url = $state('');
	let locked = $derived(busy || !!recorder || !!pending);
	let matches = $derived(
		rows.filter((row) =>
			(row.transcript ?? '')
				.toLowerCase()
				.includes(search.trim().toLowerCase()),
		),
	);

	async function run(work: () => Promise<void>) {
		if (busy) return;
		busy = true;
		error = '';
		try {
			await work();
		} catch (cause) {
			error = messageOf(cause);
		} finally {
			busy = false;
		}
	}

	onMount(() => {
		let closed = false;
		void (async () => {
			try {
				if (!crossOriginIsolated)
					throw new Error(
						'Opening the library requires cross-origin isolation.',
					);
				library = await openRecordings();
				if (closed) return await library.close();
				rows = await library.list();
				busy = false;
			} catch (cause) {
				error = 'Could not open this browser’s library. ' + messageOf(cause);
			}
		})();
		return () => {
			closed = true;
			void library?.close();
		};
	});

	function clear() {
		URL.revokeObjectURL(url);
		url = '';
		selected = undefined;
		draft = '';
	}

	onDestroy(() => {
		clear();
		if (recorder) {
			recorder.onstop = null;
			recorder.stream.getTracks().forEach((track) => track.stop());
		}
	});

	async function select(entry: Entry) {
		clear();
		selected = entry;
		draft = entry.transcript ?? '';
		url = URL.createObjectURL(await library.audio(entry.id));
	}

	async function saveTake() {
		if (!pending) return;
		const { entry, audio } = pending;
		await library.save(entry, audio);
		pending = undefined;
		search = '';
		rows = await library.list();
		await select(entry);
	}

	async function record() {
		if (!globalThis.MediaRecorder?.isTypeSupported('audio/webm')) {
			throw new Error('This browser cannot record WebM audio.');
		}
		const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
		try {
			const capture = new MediaRecorder(stream, { mimeType: 'audio/webm' });
			const chunks: Blob[] = [];
			const start = new Date();
			const id = timeId(start);
			const clock = performance.now();
			capture.ondataavailable = ({ data }) => {
				if (data.size) chunks.push(data);
			};
			capture.onstop = () => {
				stream.getTracks().forEach((track) => track.stop());
				recorder = undefined;
				if (!chunks.length) {
					error = 'The microphone produced no audio.';
					return;
				}
				pending = {
					entry: {
						id,
						recordedAt: start.toISOString(),
						durationMs: Math.round(performance.now() - clock),
						transcript: null,
						originalTranscript: null,
					},
					audio: new Blob(chunks, { type: capture.mimeType }),
				};
				void run(saveTake);
			};
			capture.start();
			recorder = capture;
		} catch (cause) {
			stream.getTracks().forEach((track) => track.stop());
			throw cause;
		}
	}

	async function save(entry: Entry) {
		const text = draft;
		await library.correct(entry.id, text);
		rows = await library.list();
		selected = rows.find((row) => row.id === entry.id);
	}

	async function send(entry: Entry) {
		const destination = endpoint.trim();
		if (
			!(await confirm({
				title: 'Send this recording for transcription?',
				description:
					'Audio and dictionary hints will go to ' +
					destination +
					'. Review the result before saving.',
				confirm: 'Send',
			}))
		)
			return;
		draft = await transcribe(await library.audio(entry.id), destination);
	}

	async function remove(entry: Entry) {
		if (
			!(await confirm({
				title: 'Delete recording?',
				description: 'This removes the audio and transcript from this browser.',
				confirm: 'Delete',
			}))
		)
			return;
		await library.remove(entry.id);
		clear();
		rows = await library.list();
	}
</script>

<svelte:window
	onbeforeunload={(event) => {
		if (dirty || pending || recorder) {
			event.preventDefault();
			event.returnValue = true;
		}
	}}
/>

<ConfirmDialog />
<main class="mx-auto flex w-full max-w-2xl flex-col gap-5 px-5 py-8">
	<header class="flex items-center justify-between gap-4">
		<h1 class="text-2xl font-semibold">Whispering</h1>
		{#if recorder}
			<Button command={{ label: 'Stop & save', run: () => recorder?.stop() }} />
		{:else}
			<Button
				command={{
					label: 'Record',
					disabled: locked || dirty,
					run: () => run(record),
				}}
			/>
		{/if}
	</header>
	<p class="text-muted-foreground text-sm">
		{#if recorder}
			Recording… Keep this tab open until you stop and save.
		{:else}
			Saved only in this browser. Download recordings you want to keep before
			clearing site data.
		{/if}
	</p>
	{#if error}<p role="alert" class="text-destructive">{error}</p>{/if}
	{#if pending && !busy}
		<p>Audio not saved yet. Keep this tab open.</p>
		{@const clip = pending}
		<div class="flex gap-2">
			<Button command={{ label: 'Retry save', run: () => run(saveTake) }} />
			<Button
				variant="outline"
				command={{
					label: 'Download unsaved audio',
					run: () => {
						const link = document.createElement('a');
						link.href = URL.createObjectURL(clip.audio);
						link.download = clip.entry.id + '.webm';
						link.click();
						setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
					},
				}}
			/>
		</div>
	{/if}
	<details>
		<summary class="cursor-pointer text-sm font-medium"
			>Transcription settings</summary
		>
		<BrowserPreferences bind:endpoint />
	</details>
	{#if selected}
		{@const entry = selected}
		<section class="flex flex-col gap-3">
			<h2 class="font-medium">{new Date(entry.recordedAt).toLocaleString()}</h2>
			{#if url}
				<audio controls src={url} class="w-full"></audio>
				<a class="text-sm underline" href={url} download={entry.id + '.webm'}
					>Download audio</a
				>
			{/if}
			{#if entry.originalTranscript}
				<details>
					<summary class="cursor-pointer text-sm font-medium"
						>Original transcript</summary
					>
					<p class="whitespace-pre-wrap">{entry.originalTranscript}</p>
				</details>
			{/if}
			<Textarea
				aria-label="Transcript"
				rows={5}
				bind:value={draft}
				disabled={locked}
				placeholder="Write a transcript or set a transcription server above."
			/>
			<div class="flex flex-wrap gap-2">
				<Button
					command={{
						label: 'Save transcript',
						disabled: locked || !dirty,
						run: () => run(() => save(entry)),
					}}
				/>
				{#if dirty}
					<Button
						variant="outline"
						command={{
							label: 'Discard changes',
							disabled: locked,
							run: () => {
								draft = entry.transcript ?? '';
							},
						}}
					/>
				{:else if endpoint.trim() && url}
					<Button
						variant="outline"
						command={{
							label: 'Transcribe',
							disabled: locked,
							run: () => run(() => send(entry)),
						}}
					/>
				{/if}
				<Button
					variant="outline"
					command={{
						label: 'Copy',
						disabled: locked || !draft,
						run: () => run(() => navigator.clipboard.writeText(draft)),
					}}
				/>
				<Button
					variant="ghost"
					command={{
						label: 'Delete',
						disabled: locked || dirty,
						run: () => run(() => remove(entry)),
					}}
				/>
			</div>
		</section>
	{/if}
	<h2 class="text-lg font-semibold">History</h2>
	<Input
		type="search"
		aria-label="Search transcripts"
		placeholder="Search transcripts"
		bind:value={search}
	/>
	<List label="Recordings">
		{#each matches as entry (entry.id)}
			<Row
				command={{
					id: entry.id,
					label: entry.transcript || 'Audio recording',
					disabled: locked || dirty,
					run: () => run(() => select(entry)),
				}}
				current={entry.id === selected?.id}
				detail={new Date(entry.recordedAt).toLocaleString()}
			/>
		{/each}
	</List>
	{#if !matches.length && !busy}
		<p class="text-muted-foreground text-sm">
			{search
				? 'No matching recordings.'
				: 'Your first recording will appear here.'}
		</p>
	{/if}
</main>
