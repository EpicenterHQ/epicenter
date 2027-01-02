/**
 * Opt-in MCP Streamable HTTP handler (`@epicenter/core/mcp`): one tool per
 * exposed action, named `<namespace>_<action>`. Listing and calling share the same
 * set of tools and schemas. `tools/call` validates and runs the action through
 * `callAction`, answering `{ data, error }` as `structuredContent`, with
 * `isError` for any error. Updates are not sent: an MCP client reads only the
 * answer.
 *
 * Mount in `defineEpicenter({ fetch })`:
 * ```ts
 * const mcp = mcpHandler({ tasks: { list: tasks.actions.list } });
 * // if (url.pathname === '/mcp') return mcp(request);
 * ```
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { TSchema } from 'typebox';
import { Compile } from 'typebox/compile';

import packageJson from '../../package.json' with { type: 'json' };
import type { Action } from '../action.js';
import { ActionError, type Answer } from '../answer.js';
import { isUploadField, type ObjectSchema } from '../field.js';
import { isPlainObject } from '../json.js';
import { isName, NAME_RULE } from '../name.js';
import { errorText } from './output.js';
import {
	type Program,
	type RegisteredAction,
	snapshotInput,
} from './program.js';
import { callAction } from './run.js';

const methodNotAllowed = (allow: string) =>
	new Response('Method not allowed', { status: 405, headers: { allow } });

type ActionMap = { readonly [action: string]: Action };
type ToolGroup = ActionMap | { readonly actions: ActionMap };
export type McpToolGroups = Readonly<Record<string, ToolGroup>>;

type McpTool = {
	target: RegisteredAction;
	listing: { name: string; description: string; inputSchema: ObjectSchema };
};

/** An answer as an MCP tool result. A failure's text is what the command prints on stderr. */
function toolResult(answer: Answer) {
	const structuredContent = answer as Record<string, unknown>;
	if (answer.error === null)
		return {
			content: [{ type: 'text' as const, text: JSON.stringify(answer) }],
			structuredContent,
		};
	return {
		isError: true,
		content: [{ type: 'text' as const, text: errorText(answer.error) }],
		structuredContent,
	};
}

function actionsOf(namespace: string, group: ToolGroup): ActionMap {
	if (!isPlainObject(group))
		throw new TypeError(
			`Expected MCP group "${namespace}" to be an object of actions`,
		);
	if ('actions' in group && isPlainObject(group.actions))
		return group.actions as ActionMap;
	return group as ActionMap;
}

const EMPTY_PROGRAM: Program = { actions: {}, apps: {} };

/**
 * Create a Web Fetch handler exposing the given actions as MCP tools over
 * Streamable HTTP (`POST`). Pass either action maps (`{ tasks: { list } }`)
 * or whole action groups (`{ tasks }`).
 */
export function mcpHandler(groups: McpToolGroups) {
	if (!isPlainObject(groups))
		throw new TypeError(
			'Expected mcpHandler to receive an object of action groups',
		);
	const tools = new Map<string, McpTool>();
	for (const [namespace, group] of Object.entries(groups)) {
		if (!isName(namespace))
			throw new TypeError(
				`MCP group name ${JSON.stringify(namespace)} must be ${NAME_RULE}`,
			);
		const actions = actionsOf(namespace, group);
		for (const [key, run] of Object.entries(actions)) {
			if (!isName(key))
				throw new TypeError(
					`MCP action ${namespace}.${JSON.stringify(key)} must be ${NAME_RULE}`,
				);
			const input: unknown =
				typeof run === 'function' ? (run as Partial<Action>).input : undefined;
			if (!isPlainObject(input))
				throw new TypeError(
					`MCP action ${namespace}.${key} must be made with defineAction`,
				);
			const schema = snapshotInput(input);
			const target: RegisteredAction = Object.freeze({
				key: Object.freeze([namespace, key] as const),
				run,
				description: run.description,
				input: schema,
				check: Compile(schema as TSchema),
			});
			const properties = Object.fromEntries(
				Object.entries(schema.properties).filter(
					([, field]) => !isUploadField(field),
				),
			);
			const missing = schema.required.find(
				(name) => !Object.hasOwn(properties, name),
			);
			if (missing !== undefined)
				throw new TypeError(
					`Cannot expose ${namespace}.${key} through MCP: required input "${missing}" is an upload`,
				);
			const name = `${namespace}_${key}`;
			tools.set(name, {
				target,
				listing: {
					name,
					description: run.description,
					inputSchema: { ...schema, properties },
				},
			});
		}
	}

	return async (request: Request) => {
		if (request.method !== 'POST') return methodNotAllowed('POST');
		const server = new Server(
			{ name: 'epicenter', version: packageJson.version },
			{ capabilities: { tools: {} } },
		);
		server.setRequestHandler(ListToolsRequestSchema, () => ({
			tools: [...tools.values()].map((tool) => tool.listing),
		}));
		server.setRequestHandler(
			CallToolRequestSchema,
			async ({ params }, extra) => {
				const tool = tools.get(params.name);
				if (!tool) {
					const [namespace = '', action = ''] = params.name.split('_');
					return toolResult(
						ActionError.NotStarted({
							message: `${namespace} has no action ${JSON.stringify(action)} available through MCP`,
						}),
					);
				}
				const input = params.arguments ?? {};
				const unknown = Object.keys(input).find(
					(key) => !Object.hasOwn(tool.listing.inputSchema.properties, key),
				);
				if (unknown !== undefined)
					return toolResult(
						ActionError.NotStarted({
							message: `${JSON.stringify(unknown)} is not an input of ${params.name} through MCP`,
						}),
					);

				const answer = await callAction(
					EMPTY_PROGRAM,
					{ target: tool.target, input },
					{ signal: extra.signal },
				);
				return toolResult(answer);
			},
		);
		const transport = new WebStandardStreamableHTTPServerTransport({
			enableJsonResponse: true,
		});
		try {
			await server.connect(transport);
			return await transport.handleRequest(request);
		} finally {
			await server.close();
		}
	};
}
