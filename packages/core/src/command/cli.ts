/**
 * The client finds a local epicenter.ts or uses the explicit --url.
 * It reads the listing at `GET /actions/` and calls an action the same
 * way a UI does, with `postAction`.
 * It never starts serve and never runs an action in its place.
 * `epicenter serve` is the process that imports the home's `epicenter.ts`;
 * `epicenter serve restart` asks that process to check its code and replace
 * itself, and `epicenter serve check` imports the program once, to say
 * whether it loads, and starts nothing. `epicenter build` imports it too,
 * to build each screen with Vite.
 */

import { basename } from 'node:path';

import { messageOf } from 'wellcrafted/error';
import { Err, Ok, type Result } from 'wellcrafted/result';

import packageJson from '../../package.json' with { type: 'json' };
import {
	ActionError,
	type Answer,
	type NotStarted,
	type Unreachable,
} from '../answer.js';
import { actionBody } from '../blob.js';
import {
	type ActionListing,
	actionPath,
	fetchFailed,
	fetchServe,
	HOME_HEADER,
	isRefusedConnection,
	type Listing,
	postAction,
	type Restart,
	type ScheduleListing,
	statusFailed,
} from '../call.js';
import { DEFAULT_UPLOAD_BYTES, isUploadField, type Upload } from '../field.js';
import { isPlainObject, parseJson } from '../json.js';
import { isName } from '../name.js';
import { serveSocket } from '../paths.js';
import { cloudCommand, hosted } from './cloud.js';
import { findHome, type Home } from './home.js';
import { printAnswer, writeErr } from './output.js';

const HELP = `epicenter                          action namespaces in this home
epicenter <namespace>              list actions in one namespace
epicenter <namespace> <action> [<input>] run an action; the input is one JSON object
  [--stdin <field>]                read nonblank UTF-8 text into one string field
  [--file <field> <path>]          repeat for a file list, or - for stdin once
epicenter serve                    serve actions, apps and schedules on loopback
epicenter serve restart            ask the running serve to check its code and restart
epicenter serve check              validate the program without running jobs
epicenter build [<path>]            build all apps or one mount (e.g. /pi)
epicenter login --owner             read all synchronized app data for one hour
epicenter --account <id> --owner [--json] [apps | collections <app> | records <app> <collection> [cursor] | record <app> <collection> <key> | document <app> <name>]
epicenter logout --account <id> --owner
epicenter login --origin <origin> [--access read|edit]
  Request one hour of access to this site. Defaults to read.
epicenter --account <id> --origin <origin> [--json] [<action> [<input>]]
epicenter logout --account <id> --origin <origin>
epicenter --version

For listings and actions from any folder, put --url <https://host[:port]>
before the namespace. Use a trusted origin. HTTP is allowed only on loopback.
Otherwise run inside a project with epicenter.ts. The local port defaults to 4747.
Put --port <number> before the command to override it, including on clients.
Serve reads no .env. Only serve, serve check and build import epicenter.ts.
epicenter serve restart: serve restarts only if the changed code loads.
After changing an app, run epicenter build <path>; serve shows the new build
without a restart. Install vite in the home. A screen's vite.config.*
takes precedence over the home config.
Exit codes: 0 done, 1 failed or may have run, 2 did not run.`;

const usage = (message: string, next = 'epicenter --help') =>
	ActionError.NotStarted({ message, next });

type Target = { url: string; label: string; headers?: Record<string, string> };

/** Check the original spelling too. URL parsing can silently discard a path. */
function remoteOrigin(value: string) {
	if (!/^https?:\/\/(?:[a-z0-9._-]+|\[[a-f0-9:.]+\])(?::\d+)?\/?$/i.test(value))
		return;
	const url = URL.parse(value);
	if (!url || url.port === '0') return;
	if (
		url.protocol === 'https:' ||
		['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
	)
		return url.origin;
}

// Brackets in IPv6 addresses are glob characters in a shell.
function clientCommand(remote?: string) {
	if (!remote) return 'epicenter';
	return `epicenter --url ${remote.includes('[') ? `"${remote}"` : remote}`;
}

/** Where the home's serve answers, and the header that names this home to it. */
const serveOf = (home: Home) => ({
	label: home.folder,
	url: `http://127.0.0.1:${home.port}`,
	headers: { [HOME_HEADER]: encodeURIComponent(home.folder) },
});

/** The listing serve answers at `GET /actions/`. */
async function fetchListing({ url, headers }: Target) {
	const { data: response, error } = await fetchServe(
		`${url}/actions/`,
		{ headers, redirect: 'manual' },
		'The connection to serve ended before its listing',
	);
	if (error !== null) return Err(error);
	// Not JSON is the same as JSON that is no listing.
	const listing = (await response.json().catch(() => undefined)) as
		Listing | undefined;
	if (isPlainObject(listing?.actions) && Array.isArray(listing?.apps))
		return Ok(listing);
	return ActionError.Unreachable({ message: 'serve sent an invalid listing' });
}

/** Names in a column, each followed by its description. */
function table(rows: [string, string][]) {
	const width = Math.max(0, ...rows.map(([name]) => name.length));
	return rows.map(([name, text]) => `${name.padEnd(width)}  ${text}`);
}

function scheduleText(schedule: ScheduleListing) {
	const format = new Intl.DateTimeFormat('en-US', {
		timeZone: schedule.timeZone,
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		timeZoneName: 'short',
	});
	const next = schedule.nextRun
		? format.format(new Date(schedule.nextRun))
		: 'None';
	return `  ${schedule.name} → ${schedule.action.join(' ')} · Next run ${next}`;
}

/** How long ago `iso` was, in the largest whole unit, or undefined when it is no time. */
function ago(iso: string | undefined) {
	const seconds = Math.floor((Date.now() - Date.parse(iso ?? '')) / 1000);
	if (!Number.isFinite(seconds)) return undefined;
	const [count, unit] =
		seconds < 60
			? [Math.max(0, seconds), 's']
			: seconds < 3600
				? [Math.floor(seconds / 60), 'm']
				: seconds < 86_400
					? [Math.floor(seconds / 3600), 'h']
					: [Math.floor(seconds / 86_400), 'd'];
	return `${count}${unit} ago`;
}

/** What bare `epicenter` prints. */
function homeText(listing: Listing, label: string, command: string) {
	const started = ago(listing.startedAt);
	const lines = [
		`Home: ${label} (epicenter ${listing.version}${started ? `, started ${started}` : ''})`,
		'',
	];
	if (listing.problem) return [...lines, listing.problem].join('\n');
	if (listing.apps.length) lines.push('Apps: ' + listing.apps.join('  '), '');
	if (!Object.keys(listing.actions).length)
		return [
			...lines,
			'No actions yet: epicenter.ts passes none to defineEpicenter.',
		].join('\n');
	return [
		...lines,
		...table(
			Object.entries(listing.actions).map(([name, actions]) => {
				const names = Object.keys(actions);
				return [
					name,
					names.slice(0, 5).join(', ') +
						(names.length > 5 ? ` (+${names.length - 5})` : ''),
				];
			}),
		),
		'',
		`Run: ${command} <namespace>`,
		...(listing.schedules?.length
			? ['', 'Scheduled actions', ...listing.schedules.map(scheduleText)]
			: []),
	].join('\n');
}

/** What `epicenter <namespace>` prints: each action, and the keys its input takes. */
function namespaceText(
	name: string,
	actions: Record<string, ActionListing>,
	command: string,
) {
	const keys = ({ properties, required }: ActionListing['input']) =>
		Object.keys(properties)
			.map((key) => (required.includes(key) ? key : `${key}?`))
			.join(', ');
	return [
		`${name}:`,
		'',
		...table(
			Object.entries(actions).map(([key, action]) => {
				const input = keys(action.input);
				return [
					key,
					input ? `${action.description} (${input})` : action.description,
				];
			}),
		),
		'',
		`Run: ${command} ${name} <action> '{"key":"value"}'`,
	].join('\n');
}

/** How long `epicenter serve restart` waits for the new serve's listing. */
const RESTART_MS = 60_000;

/**
 * Ask the home's serve to restart, and wait until a serve that started
 * after the request answers its listing. The command runs on the same
 * computer as serve, so it compares serve's `startedAt` with its own clock.
 * A connection cut after the request was sent means serve may be
 * restarting, since a restart asked from inside serve, such as from a chat,
 * stops the caller too; so that case waits like a plain yes.
 */
export async function restartServe(
	home: Home,
	{ waitMs = RESTART_MS } = {},
): Promise<Result<string, NotStarted | Unreachable>> {
	const { url, headers } = serveOf(home);
	const asked = Date.now();
	const { data: response, error } = await fetch('http://localhost/restart', {
		unix: serveSocket(home.folder),
		method: 'POST',
		headers: { 'user-agent': `epicenter/${packageJson.version}` },
	}).then(
		(response) => Ok(response),
		(cause: unknown) =>
			fetchFailed(
				cause,
				'The connection to serve ended before the restart answer',
			),
	);
	if (error !== null && error.name === 'NotStarted') return Err(error);
	if (response !== null) {
		if (response.status !== 200) {
			void response.body?.cancel().catch(() => undefined);
			return statusFailed(response);
		}
		const body = (await response.json().catch(() => undefined)) as
			Restart | undefined;
		if (body?.restarting === false)
			return ActionError.NotStarted({ message: body.problem });
	}
	// The wait starts now: the request itself lasted as long as serve's check.
	const deadline = Date.now() + waitMs;
	/** What the last look found: nothing listening, no answer, or the serve that was asked. */
	let seen: 'refused' | 'silent' | 'unchanged' = 'refused';
	for (;;) {
		const left = deadline - Date.now();
		if (left <= 0) break;
		const listing = await fetch(`${url}/actions/`, {
			headers,
			signal: AbortSignal.timeout(left),
		}).then(
			(response) =>
				response.json().catch(() => undefined) as Promise<Listing | undefined>,
			(cause: unknown) => (isRefusedConnection(cause) ? 'refused' : undefined),
		);
		const listed =
			typeof listing === 'object' &&
			isPlainObject(listing.actions) &&
			Array.isArray(listing.apps);
		seen = listing === 'refused' ? 'refused' : listed ? 'unchanged' : 'silent';
		if (listed && Date.parse(listing.startedAt) > asked) {
			const count = Object.keys(listing.actions).length;
			const text = `serve restarted: epicenter ${listing.version}, ${count} ${count === 1 ? 'namespace' : 'namespaces'}, ${listing.apps.length} ${listing.apps.length === 1 ? 'app' : 'apps'}`;
			return Ok(listing.problem ? `${text}\n${listing.problem}` : text);
		}
		await Bun.sleep(Math.min(100, Math.max(0, deadline - Date.now())));
	}
	const seconds = Math.round(waitMs / 1000);
	return ActionError.Unreachable({
		message: {
			refused: `serve has not come back after ${seconds} s; its output says why`,
			silent: `serve is up but has not answered its listing after ${seconds} s: it is still loading, or hung`,
			unchanged: `serve has not restarted after ${seconds} s; its output says why`,
		}[seen],
	});
}

/** EOF does not reveal the producer's exit status. Never send a partial read on error. */
async function readStdin(key: string, limit: number) {
	if (process.stdin.isTTY) return usage('Pipe or redirect input into stdin');
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	try {
		for await (const chunk of Bun.stdin.stream()) {
			size += chunk.byteLength;
			if (size > limit)
				return usage(`${key} exceeds the stdin limit of ${limit} bytes`);
			chunks.push(chunk);
		}
	} catch {
		return usage('Could not read stdin');
	}
	return Ok(chunks);
}

// Check all arguments and file sizes before consuming the one possible pipe.
async function withInputs(
	target: Target,
	namespace: string,
	action: string,
	values: Record<string, unknown>,
	args: string[],
) {
	const { data: listing, error } = await fetchListing(target);
	if (error !== null) return Err(error);
	const group = Object.hasOwn(listing.actions, namespace)
		? listing.actions[namespace]
		: undefined;
	const schema =
		group && Object.hasOwn(group, action) ? group[action]?.input : undefined;
	const inputs = new Map<
		string,
		{ field: Upload; files: File[]; remaining: number }
	>();
	let pipe: { key: string; index?: number } | undefined;
	for (let i = 0; i < args.length;) {
		const flag = args[i++];
		const key = args[i++];
		if (!key || (flag !== '--file' && flag !== '--stdin'))
			return usage('Expected --stdin <field> or --file <field> <path>');
		const field = schema?.properties[key];
		if (Object.hasOwn(values, key)) return usage(`Repeated input field ${key}`);
		if (flag === '--stdin') {
			if (pipe) return usage('Use stdin for only one field');
			if (!isPlainObject(field) || field.type !== 'string')
				return usage(`${namespace} ${action} does not accept text for ${key}`);
			pipe = { key };
			continue;
		}
		const path = args[i++];
		if (!path) return usage('Expected --file <field> <path>');
		if (!isUploadField(field))
			return usage(`${namespace} ${action} does not accept a file for ${key}`);
		const group = inputs.get(key) ?? {
			field,
			files: [] as File[],
			remaining: field['x-maxBytes'] ?? DEFAULT_UPLOAD_BYTES,
		};
		const files = group.files;
		const count = files.length + Number(pipe?.key === key);
		if (field.type !== 'array' && count)
			return usage(`Repeated input field ${key}`);
		if (field.type === 'array' && count >= field.maxItems)
			return usage(`Too many files for ${key}`);
		if (path === '-') {
			if (pipe) return usage('Use stdin for only one field');
			pipe = { key, index: files.length };
		} else {
			const file = Bun.file(path);
			if (!(await file.exists())) return usage(`Cannot read file ${path}`);
			group.remaining -= file.size;
			if (group.remaining < 0)
				return usage(`${key} exceeds the file size limit`);
			files.push(new File([file], basename(path), { type: file.type }));
		}
		inputs.set(key, group);
	}
	if (pipe && pipe.index === undefined) {
		const { data, error } = await readStdin(pipe.key, DEFAULT_UPLOAD_BYTES);
		if (error) return Err(error);
		let text: string;
		try {
			text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
				Buffer.concat(data),
			);
		} catch {
			return usage('Expected UTF-8 text on stdin');
		}
		if (!text.trim()) return usage('Expected nonblank text on stdin');
		Object.defineProperty(values, pipe.key, { value: text, enumerable: true });
	}
	for (const [key, { files, field, remaining }] of inputs) {
		if (pipe?.key === key && pipe.index !== undefined) {
			const { data, error } = await readStdin(key, remaining);
			if (error) return Err(error);
			files.splice(pipe.index, 0, new File(data, 'stdin'));
		}
		Object.defineProperty(values, key, {
			value: field.type === 'array' ? files : files[0],
			enumerable: true,
		});
	}
	return Ok(actionBody(values));
}

/** Run the command `words` and give its answer, which `runCli` prints. */
async function runCommand(words: string[], remote?: string): Promise<Answer> {
	let port: number | undefined;
	if (words[0] === '--port') {
		if (remote) return usage('Use either --url or --port');
		port = Number(words[1]);
		if (!/^\d+$/.test(words[1] ?? '') || port < 1 || port > 65535)
			return usage('--port needs a whole number from 1 to 65535');
		words = words.slice(2);
	}
	const [namespace, action, input, ...extra] = words;
	if (namespace === 'serve' || namespace === 'build') {
		if (remote)
			return usage(`${namespace} requires a local home. Remove --url.`);
		const args = words.slice(1);
		const [subcommand] = args;
		if (namespace === 'serve') {
			if (
				args.length > 1 ||
				(subcommand !== undefined &&
					subcommand !== 'check' &&
					subcommand !== 'restart')
			)
				return usage(
					'Usage: epicenter serve [check] or epicenter serve restart',
				);
		} else if (
			args.length > 1 ||
			(subcommand !== undefined && !subcommand.startsWith('/'))
		) {
			return usage('Usage: epicenter build [<path>]');
		}
		const { data: home, error } = findHome(process.cwd(), port);
		if (error) return Err(error);
		if (namespace === 'build') {
			const { buildHome } = await import('./build.js');
			return buildHome(home, subcommand);
		}
		if (subcommand === 'restart') return restartServe(home);
		if (subcommand === 'check') {
			const { checkHome } = await import('./restart.js');
			return checkHome(home);
		}
		const { serveHome } = await import('./serve.js');
		return serveHome(home);
	}
	const optionIndex = words.findIndex(
		(word, i) => i >= 2 && (word === '--stdin' || word === '--file'),
	);
	const flag = words
		.slice(0, optionIndex < 0 ? words.length : optionIndex)
		.find((word) => word.startsWith('-'));
	if (flag) return usage(`${flag} is not an option here`);
	if (namespace !== undefined && !isName(namespace))
		return usage(
			`${JSON.stringify(namespace)} is not a namespace name`,
			'epicenter',
		);
	if (action !== undefined && !isName(action))
		return usage(
			`Name an action of ${namespace} before its input`,
			`epicenter ${namespace}`,
		);
	if (extra.length && optionIndex < 0)
		return usage(
			'The input is one argument, a JSON object; quote it whole',
			`epicenter ${namespace}`,
		);
	let target: Target;
	if (remote) {
		target = {
			url: remote,
			label: remote,
		};
	} else {
		const { data: home, error } = findHome(process.cwd(), port);
		if (error) return Err(error);
		target = serveOf(home);
	}
	if (namespace !== undefined && action !== undefined) {
		// Serve reads and checks the input, as typed. Each update is one line
		// of JSON on stderr, as it arrives.
		let body: string | FormData = input ?? '{}';
		if (optionIndex >= 0) {
			if (optionIndex > 3)
				return usage('Put --stdin or --file after the optional JSON object');
			const values = optionIndex === 2 ? {} : parseJson(body);
			if (!isPlainObject(values))
				return usage('Expected a JSON object before --stdin or --file');
			const { data: withFiles, error: inputsError } = await withInputs(
				target,
				namespace,
				action,
				values,
				words.slice(optionIndex),
			);
			if (inputsError !== null) return Err(inputsError);
			body = withFiles;
		}
		return postAction(`${target.url}${actionPath(namespace, action)}`, body, {
			headers: target.headers,
			redirect: 'manual',
			onUpdate: (update) => writeErr(JSON.stringify(update)),
		});
	}
	const { data: listing, error: unlisted } = await fetchListing(target);
	if (unlisted) return Err(unlisted);
	const command = clientCommand(remote);
	if (namespace === undefined)
		return Ok(homeText(listing, target.label, command));
	const found = Object.hasOwn(listing.actions, namespace)
		? listing.actions[namespace]
		: undefined;
	if (!found)
		return ActionError.NotStarted({
			message: `There is no action namespace "${namespace}"`,
			next: 'epicenter',
		});
	return Ok(namespaceText(namespace, found, command));
}

/** Run the command and return its exit code, so the entry point lets stdout drain. */
export async function runCli(argv: string[], host = hosted) {
	// Owner record keys and pagination cursors are opaque positional data.
	const owner = argv[0] === '--account' && argv[2] === '--owner';
	const action = argv[3] === '--json' ? 4 : 3;
	const flags =
		owner && (argv[action] === 'record' || argv[action] === 'records')
			? argv.slice(0, action + 3)
			: argv;
	if (flags.includes('--help') || flags.includes('-h'))
		return printAnswer(Ok(HELP));
	if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-V'))
		return printAnswer(Ok(`epicenter ${packageJson.version}`));
	if (
		argv[0] === '--account' ||
		(['login', 'logout'].includes(argv[0] ?? '') && argv[1]?.startsWith('--'))
	) {
		const pos = owner ? 3 : 4;
		const json = argv[0] === '--account' && argv[pos] === '--json';
		if (json) argv = [...argv.slice(0, pos), ...argv.slice(pos + 1)];
		let answer: Answer = await cloudCommand(argv, host).catch(() =>
			ActionError.Unreachable({
				message:
					'Could not complete the hosted command. Check your connection and credential store. Verify any write before trying again.',
			}),
		);
		if (answer.error?.next?.startsWith('epicenter')) {
			answer = Err({ ...answer.error, next: undefined });
		}
		if (json) {
			process.stdout.write(`${JSON.stringify(answer)}\n`);
			return answer.error ? (answer.error.name === 'NotStarted' ? 2 : 1) : 0;
		}
		return printAnswer(answer);
	}
	let remote: string | undefined;
	if (argv[0] === '--url') {
		remote = remoteOrigin(argv[1] ?? '');
		if (!remote)
			return printAnswer(
				usage(
					'--url needs an HTTPS origin such as https://studio.example:4747 or a loopback HTTP origin',
				),
			);
		argv = argv.slice(2);
	}
	// A throw may come after serve was asked, so the command cannot say
	// whether the action ran: Unreachable, never NotStarted, which a script
	// may retry.
	const answer: Answer = await runCommand(argv, remote).catch((cause) =>
		ActionError.Unreachable({ message: messageOf(cause) }),
	);
	if (!remote || !answer.error) return printAnswer(answer);

	// A suggestion from serve assumes its caller is in the same home.
	const { name, message, next } = answer.error;
	return printAnswer(
		Err({
			name,
			message: `${remote}: ${message}`,
			next:
				typeof next === 'string' && !/^epicenter (serve|build)( |$)/.test(next)
					? next.replace(/^epicenter(?= [a-z]|$)/, clientCommand(remote))
					: undefined,
		}),
	);
}
