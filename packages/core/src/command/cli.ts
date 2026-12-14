/**
 * The `epicenter` command. It runs no app code: it finds its home by walking
 * up to the marker, and asks that home's serve, reading the listing at
 * `GET /actions/` and calling an action as a UI does, with `postAction`.
 * It never starts serve and never runs an action in its place.
 * `epicenter serve` is the process that imports the home's `epicenter.ts`;
 * `epicenter serve restart` asks that process to check its code and replace
 * itself, and `epicenter serve check` imports the program once, to say
 * whether it loads, and starts nothing. `epicenter build` imports it too,
 * to build each app's UI page with Vite.
 */

import { basename } from 'node:path';
import { extractErrorMessage } from 'wellcrafted/error';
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
	type AppListing,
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
import { findHome, type Home, isPort } from './home.js';
import { printAnswer, writeErr } from './output.js';

const HELP = `epicenter                          every app in this home
epicenter <app>                    what an app can do
epicenter <app> <action> [<input>] run an action; the input is one JSON object
  [--file <field> <path>]          repeat for a file list, or - for stdin once
epicenter serve [--host]           serve locally; --host enables shared jobs
epicenter serve restart            ask the running serve to check its code and restart
epicenter serve check [--host]     check the selected startup mode; start nothing
epicenter build [--host] [<app>]   build every app's UI, or one app's, with Vite
epicenter --version

Run inside a project with epicenter.ts. The local port defaults to 4747.
Put --port <number> before the command to override it, including on clients.
Existing package.json markers still supply the port. Only --host enables shared jobs.
--host keeps the listener on 127.0.0.1. It does not expose a network port.
Serve reads no .env. Only serve, serve check and build import your apps.
epicenter serve restart: serve restarts only if the changed code loads.
After changing a UI, run epicenter build <app>; serve shows the new build
without a restart. Building needs vite in the home's package.json, and
uses the home's vite.config.ts for plugins.
Exit codes: 0 done, 1 failed or may have run, 2 did not run.`;

const usage = (message: string, next = 'epicenter --help') =>
	ActionError.NotStarted({ message, next });

/** Where the home's serve answers, and the header that names this home to it. */
const serveOf = (home: Home) => ({
	url: `http://127.0.0.1:${home.port}`,
	headers: { [HOME_HEADER]: encodeURIComponent(home.folder) },
});

/** The listing serve answers at `GET /actions/`. */
async function fetchListing(home: Home) {
	const { url, headers } = serveOf(home);
	const { data: response, error } = await fetchServe(
		`${url}/actions/`,
		{ headers },
		'The connection to serve ended before its listing',
	);
	if (error !== null) return Err(error);
	// Not JSON is the same as JSON that is no listing.
	const listing = (await response.json().catch(() => undefined)) as
		| Listing
		| undefined;
	if (Array.isArray(listing?.apps)) return Ok(listing);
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
function homeText(listing: Listing, home: Home) {
	const started = ago(listing.startedAt);
	const lines = [
		`Home: ${home.folder} (epicenter ${listing.version}${started ? `, started ${started}` : ''})`,
		'',
	];
	if (listing.problem) return [...lines, listing.problem].join('\n');
	if (!listing.apps.length)
		return [
			...lines,
			'No apps yet: epicenter.ts passes none to defineEpicenter.',
		].join('\n');
	return [
		...lines,
		...table(listing.apps.map((app) => [app.name, app.description])),
		'',
		'Run: epicenter <app>',
		...(listing.schedules?.length
			? ['', 'Scheduled actions', ...listing.schedules.map(scheduleText)]
			: []),
	].join('\n');
}

/** What `epicenter <app>` prints: each action, and the keys its input takes. */
function appText({ name, description, actions }: AppListing) {
	const keys = ({
		properties,
		required,
	}: AppListing['actions'][number]['input']) =>
		Object.keys(properties)
			.map((key) => (required.includes(key) ? key : `${key}?`))
			.join(', ');
	return [
		`${name}: ${description}`,
		'',
		...table(
			actions.map((action) => {
				const input = keys(action.input);
				return [
					action.name,
					input ? `${action.description} (${input})` : action.description,
				];
			}),
		),
		'',
		`Run: epicenter ${name} <action> '{"key":"value"}'`,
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
	const { data: response, error } = await fetch(`${url}/serve/restart`, {
		method: 'POST',
		headers: { ...headers, 'user-agent': `epicenter/${packageJson.version}` },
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
			| Restart
			| undefined;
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
		const listed = typeof listing === 'object' && Array.isArray(listing.apps);
		seen = listing === 'refused' ? 'refused' : listed ? 'unchanged' : 'silent';
		if (listed && Date.parse(listing.startedAt) > asked) {
			const count = listing.apps.length;
			const text = `serve restarted: epicenter ${listing.version}, ${count} ${count === 1 ? 'app' : 'apps'}`;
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

// Check all arguments and file sizes before consuming the one possible pipe.
async function withFiles(
	home: Home,
	app: string,
	action: string,
	values: Record<string, unknown>,
	args: string[],
) {
	const { data: listing, error } = await fetchListing(home);
	if (error !== null) return Err(error);
	const schema = listing.apps
		.find((item) => item.name === app)
		?.actions.find((item) => item.name === action)?.input;
	const inputs = new Map<
		string,
		{ field: Upload; files: File[]; remaining: number }
	>();
	let pipe: { key: string; index: number } | undefined;
	for (let i = 0; i < args.length; i += 3) {
		const key = args[i + 1],
			path = args[i + 2];
		if (args[i] !== '--file' || !key || !path)
			return usage('Expected --file <field> <path>');
		const field = schema?.properties[key];
		if (!isUploadField(field))
			return usage(`${app} ${action} does not accept a file for ${key}`);
		const group = inputs.get(key) ?? {
			field,
			files: [] as File[],
			remaining: field['x-maxBytes'] ?? DEFAULT_UPLOAD_BYTES,
		};
		const files = group.files;
		const count = files.length + Number(pipe?.key === key);
		if (Object.hasOwn(values, key) || (field.type === 'string' && count))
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
	for (const [key, { files, field, remaining }] of inputs) {
		if (pipe?.key === key) {
			if (process.stdin.isTTY)
				return usage('Pipe or redirect a file into stdin');
			const chunks: Uint8Array<ArrayBuffer>[] = [];
			let size = 0;
			try {
				for await (const chunk of Bun.stdin.stream()) {
					size += chunk.byteLength;
					if (size > remaining)
						return usage(
							`${key} exceeds the stdin limit of ${remaining} bytes`,
						);
					chunks.push(chunk);
				}
			} catch {
				return usage('Could not read stdin');
			}
			files.splice(pipe.index, 0, new File(chunks, 'stdin'));
		}
		Object.defineProperty(values, key, {
			value: field.type === 'array' ? files : files[0],
			enumerable: true,
		});
	}
	return Ok(actionBody(values));
}

/** Run the command `words` and give its answer, which `runCli` prints. */
async function runCommand(words: string[]): Promise<Answer> {
	let port: number | undefined;
	if (words[0] === '--port') {
		if (!/^\d+$/.test(words[1] ?? '') || !isPort(Number(words[1])))
			return usage('--port needs a whole number from 1 to 65535');
		port = Number(words[1]);
		words = words.slice(2);
	}
	const [app, action, input, ...extra] = words;
	if (app === 'serve' || app === 'build') {
		const args = words.slice(1);
		const host = args.includes('--host');
		if (host) args.splice(args.indexOf('--host'), 1);
		const [subcommand] = args;
		if (app === 'serve') {
			if (
				args.length > 1 ||
				(subcommand !== undefined &&
					subcommand !== 'check' &&
					(subcommand !== 'restart' || host))
			)
				return usage(
					'Usage: epicenter serve [check] [--host] or epicenter serve restart',
				);
		} else if (
			args.length > 1 ||
			(subcommand !== undefined && !isName(subcommand))
		) {
			return usage('Usage: epicenter build [--host] [<app>]');
		}
		const { data: home, error } = findHome();
		if (error) return Err(error);
		if (port !== undefined) home.port = port;
		if (app === 'build') {
			const { buildHome } = await import('./build.js');
			return buildHome(home, subcommand, host);
		}
		if (subcommand === 'restart') return restartServe(home);
		if (subcommand === 'check') {
			const { checkHome } = await import('./restart.js');
			return checkHome(home, host);
		}
		const { serveHome } = await import('./serve.js');
		return serveHome(home, host);
	}
	const fileIndex = words.indexOf('--file', 2);
	const flag = words
		.slice(0, fileIndex < 0 ? words.length : fileIndex)
		.find((word) => word.startsWith('-'));
	if (flag) return usage(`${flag} is not an option here`);
	if (app !== undefined && !isName(app))
		return usage(`${JSON.stringify(app)} is not an app's name`, 'epicenter');
	if (action !== undefined && !isName(action))
		return usage(
			`Name an action of ${app} before its input`,
			`epicenter ${app}`,
		);
	if (extra.length && fileIndex < 0)
		return usage(
			'The input is one argument, a JSON object; quote it whole',
			`epicenter ${app}`,
		);
	const { data: home, error } = findHome();
	if (error) return Err(error);
	if (port !== undefined) home.port = port;
	if (app !== undefined && action !== undefined) {
		const { url, headers } = serveOf(home);
		// Serve reads and checks the input, as typed. Each update is one line
		// of JSON on stderr, as it arrives.
		let body: string | FormData = input ?? '{}';
		if (fileIndex >= 0) {
			if (fileIndex > 3)
				return usage('Put --file after the optional JSON object');
			const values = fileIndex === 2 ? {} : parseJson(body);
			if (!isPlainObject(values))
				return usage('Expected a JSON object before --file');
			const result = await withFiles(
				home,
				app,
				action,
				values,
				words.slice(fileIndex),
			);
			if (result.error !== null) return result;
			body = result.data;
		}
		return postAction(`${url}${actionPath(app, action)}`, body, {
			headers,
			onUpdate: (update) => writeErr(JSON.stringify(update)),
		});
	}
	const { data: listing, error: unlisted } = await fetchListing(home);
	if (unlisted) return Err(unlisted);
	if (app === undefined) return Ok(homeText(listing, home));
	const found = listing.apps.find((each) => each.name === app);
	if (!found)
		return ActionError.NotStarted({
			message: `There is no app "${app}"`,
			next: 'epicenter',
		});
	return Ok(appText(found));
}

/** Run the command and return its exit code, so the entry point lets stdout drain. */
export async function runCli(argv: string[]) {
	if (argv.includes('--help') || argv.includes('-h'))
		return printAnswer(Ok(HELP));
	if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-V'))
		return printAnswer(Ok(`epicenter ${packageJson.version}`));
	// A throw may come after serve was asked, so the command cannot say
	// whether the action ran: Unreachable, never NotStarted, which a script
	// may retry.
	return printAnswer(
		await runCommand(argv).catch((cause) =>
			ActionError.Unreachable({ message: extractErrorMessage(cause) }),
		),
	);
}
