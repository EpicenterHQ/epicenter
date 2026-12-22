<script lang="ts">
	import '../../styles/app-themes.css';
	import '../../styles/launcher.css';
	import '../../styles/developer.css';

	import { ArrowUpRight, Check } from '@lucide/svelte';

	import Launcher from '../../components/Launcher.svelte';
	import { code } from '../../launcher/code';
	import BaseLayout from '../../layouts/BaseLayout.svelte';

	const repo = 'https://github.com/EpicenterHQ/epicenter';
	const install = 'bun add @epicenter/core';

	// Text inside <pre> is kept here as strings, so no formatter can move its line breaks.
	// Every output below was copied from a run against @epicenter/core 0.3.0.
	const terminal = `<i>$</i> <b>epicenter tasks add</b> '{"title":"Renew passport"}'
{
  "path": "data/tasks/2026-12-10T06-21-51-649Z-x2u78mud.md",
  "id": "2026-12-10T06-21-51-649Z-x2u78mud",
  "done": false,
  "body": "Renew passport"
}`;
	const agent = `<b>tasks_add</b> {"title":"Email the landlord"}
<i>→</i> {"data":{
 "path":"data/tasks/2026-12-10T06-21-51-661Z-zo9cvlme.md",
 "id":"2026-12-10T06-21-51-661Z-zo9cvlme",
 "done":false,"body":"Email the landlord"},
 "error":null}

<i>They see one tool per action:
tasks_add, tasks_list and tasks_done.</i>`;
	const landed = [
		{
			file: '2026-12-10T06-21-51-649Z-x2u78mud.md',
			text: '---\ndone: <b>true</b>\n---\nRenew passport',
			how: 'Added in the terminal, ticked on the phone.',
		},
		{
			file: '2026-12-10T06-21-51-661Z-zo9cvlme.md',
			text: '---\ndone: <b>false</b>\n---\nEmail the landlord',
			how: 'Added by the agent, showing on the phone.',
		},
	];
	const tree = `~/Epicenter
  epicenter.ts     <b>+${code.reading.added} lines</b>
  apps/
    tasks/
    reading/       <b>new</b>
      index.ts     <b>${code.reading.own} lines</b>
  data/
    tasks/
    books/         <i>fills as you use it</i>`;
	const serve = '<i>$</i> bun x --no-install <b>epicenter serve</b>';
	const packageJson = '{"private": true, "type": "module"}';
	const installAndStart = `<i>$</i> ${install}\n${serve}`;
	const restart = '<i>$</i> bun x --no-install <b>epicenter serve restart</b>';
	const firstTask = `<i>$</i> bun x --no-install <b>epicenter tasks add</b> '{"title":"Renew passport"}'
<i>$</i> <b>claude mcp add</b> --transport http epicenter http://127.0.0.1:4747/`;
	const agentPrompt = `Set up an Epicenter on this computer using @epicenter/core and its README (node_modules/@epicenter/core/README.md, especially "Write an app").
If I already have an Epicenter, check what’s there and extend it without replacing my apps or records. If I don’t, start in a new empty private folder that is not inside another Git repository. Ask before installing anything.
Build me a task list (using the example in the Epicenter README), check it with tsc --noEmit and epicenter serve check, add a sample task, mark it done, read it back, and show me its Markdown file. Write a short AGENTS.md pointing future sessions at @epicenter/core’s README, and give me the command to run epicenter serve and add my next task.`;
</script>

<BaseLayout
	developer
	title="Epicenter.md | Build the apps you wish existed"
	description="An open-source TypeScript framework for personal software. Your apps and data live together on a computer you control."
>
	<main id="main">
		<Launcher>
			<section class="wrap poster">
				<h1 class="display">Build the apps you wish existed.</h1>
				<p class="define">
					An open-source TypeScript framework for personal software. Your apps
					and data live together on a computer you control.
				</p>
				<div class="get">
					<a class="cta tall" href="#tonight">Set it up</a>
				</div>
				<small>Developer preview · macOS and Linux · Bun · AGPL</small>
			</section>
		</Launcher>
		<div class="wrap">
			<p class="aside">
				Each app is a few functions in a folder.
				<span><code>epicenter serve</code> runs them all.</span>
			</p>
		</div>

		<section class="wrap sec" id="ways">
			<h2 class="display">Every action, three ways in.</h2>
			<p class="lead">
				You write <code>add</code> once. It is a command in your terminal, a tool
				your agent can call and a button on the app’s page on your phone, and all
				three write the same folder. There is no separate API for agents.
			</p>
			<div class="ways">
				<figure class="way">
					<figcaption>Your terminal <span>command line</span></figcaption>
					<pre>{@html terminal}</pre>
				</figure>
				<figure class="way">
					<figcaption>Claude Code or Codex <span>MCP</span></figcaption>
					<pre>{@html agent}</pre>
				</figure>
				<figure class="way">
					<figcaption>Your phone <span>the app’s own page</span></figcaption>
					<div
						class="phone"
						data-skin="tasks"
						role="img"
						aria-label="The Tasks app on a phone, showing both tasks, with Renew passport ticked"
					>
						<div class="app-head">
							<span class="app-mark" aria-hidden="true"></span>
							<p class="app-name">Tasks</p>
						</div>
						<ul class="list" data-divided>
							<li class="row">
								<span class="tick" data-state="checked"
									><Check size={14} strokeWidth={3} aria-hidden="true" /></span
								>
								<span class="row-button struck">Renew passport</span>
							</li>
							<li class="row">
								<span class="tick" data-state="unchecked"></span>
								<span class="row-button">Email the landlord</span>
							</li>
						</ul>
					</div>
				</figure>
			</div>
			<p class="flow">
				<span
					>the same actions, <b>tasks.add</b> and <b>tasks.done</b>, running on
					your computer</span
				>
			</p>
			<div class="lands">
				<p class="lands-head">
					<code>~/Epicenter/data/tasks/</code>
					<span>one Markdown file per task, whoever added it</span>
				</p>
				<ul>
					{#each landed as task}
						<li>
							<p>{task.file}</p>
							<pre>{@html task.text}</pre>
							<small>{task.how}</small>
						</li>
					{/each}
				</ul>
			</div>
		</section>

		<section class="wrap sec" id="agent">
			<h2 class="display">Your agent writes the next one.</h2>
			<p class="lead">
				No apps come in the box, and there is no template to keep up with. An
				app is one function in one folder, small enough for Claude Code or Codex
				to write from a short request.
			</p>
			<ol class="steps">
				<li>
					<h3>Ask for it</h3>
					<blockquote>
						“Add a reading log to my Epicenter. I want to add a book, start it,
						and finish it with a rating out of five.”
					</blockquote>
				</li>
				<li>
					<h3>It adds a folder</h3>
					<!-- The directory tree preserves indentation and scrolls horizontally on small screens. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<pre class="tree" tabindex="0">{@html tree}</pre>
					<p>
						Those are the Reading log’s actions above, all of them. Its page is
						a folder of its own. Read it before you run it.
					</p>
				</li>
				<li>
					<h3>Restart serve</h3>
					<pre>{@html restart}</pre>
					<p>
						<code>epicenter serve</code> imports your code once, so a new app
						needs a restart, which runs only if the new code loads. Then
						<code>epicenter reading add</code> is a command and
						<code>reading_add</code> is a tool your agent can call.
					</p>
				</li>
			</ol>
		</section>

		<section class="wrap sec" id="tonight">
			<h2 class="display">Set it up.</h2>
			<p class="lead">
				The developer preview runs on macOS and Linux with
				<a class="more" href="https://bun.sh">Bun</a>. Start with your coding
				agent, or try it by hand below.
			</p>
			<div class="agent-setup">
				<h3>Paste this into Claude Code or Codex</h3>
				<p>
					Swap “task list” for any app you want—a reading log that remembers who
					recommended each book, a climbing log, or a daily journal.
				</p>
				<button type="button" class="prompt" data-copy={agentPrompt}>
					<pre>{agentPrompt}</pre>
					<span data-copied>Copy</span>
				</button>
			</div>
			<p class="lead">Or try it by hand.</p>
			<ol class="steps four">
				<li>
					<h3>Make an empty private folder</h3>
					<p>
						Outside any existing Git repository. Add a
						<code>package.json</code>
						with these contents (Git is optional until you want history):
					</p>
					<pre>{@html packageJson}</pre>
				</li>
				<li>
					<h3>Save the Tasks app</h3>
					<p>
						Copy <code>epicenter.ts</code> and
						<code>apps/tasks/index.ts</code> from
						<a class="more" href={`${repo}#one-app-every-way-to-call-it`}
							>the README</a
						>: the Tasks app above, as two whole files.
					</p>
				</li>
				<li>
					<h3>Install the package and start</h3>
					<pre>{@html installAndStart}</pre>
				</li>
				<li>
					<h3>Add a task, then ask your agent</h3>
					<p>
						From a second terminal in the same folder. Then ask Claude Code to
						add one, or connect Codex with <code>codex mcp add</code>.
					</p>
					<pre>{@html firstTask}</pre>
				</li>
			</ol>
			<div class="go">
				<a class="cta tall" href={`${repo}#set-it-up`}
					>Open the guide on GitHub
					<ArrowUpRight size={15} aria-hidden="true" /></a
				>
				<a class="more" href="https://go.epicenter.so/discord">Ask in Discord</a
				>
			</div>
		</section>

		<section class="wrap sec" id="limits">
			<h2 class="display">What it doesn’t do.</h2>
			<ul class="limits">
				<li>
					<b>One person per Epicenter.</b>
					<span
						>Anyone who can reach your Epicenter’s computer can do everything in
						it. There are no accounts.</span
					>
				</li>
				<li>
					<b>The computer stays on.</b>
					<span
						>Your apps run on it, so your agent reaches them only while it is
						awake, and your phone only over a private network such as Tailscale.</span
					>
				</li>
				<li>
					<b>No apps come bundled.</b>
					<span
						>You or your agent write them, pages included. The package is the
						framework and the
						<code>epicenter</code> command.</span
					>
				</li>
				<li>
					<b>Actions don’t commit to Git.</b>
					<span
						>An action writes the file and stops. Your Epicenter can be a Git
						repository, and committing is up to you.</span
					>
				</li>
				<li>
					<b>Pages aren’t live by default.</b>
					<span
						>A page shows a change made elsewhere when it reloads or asks again,
						unless the app streams changes to it.</span
					>
				</li>
				<li>
					<b>Mail and photos stay at Google.</b>
					<span
						>An app can work with a service’s data through its actions.
						Epicenter doesn’t move it onto your disk for you.</span
					>
				</li>
			</ul>
		</section>
	</main>
</BaseLayout>
