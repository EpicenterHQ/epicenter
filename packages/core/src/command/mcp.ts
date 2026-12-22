/**
 * MCP for `epicenter serve`, at `POST /mcp` and `POST /`: one tool per eligible action, named
 * `<app>_<action>`, and nothing else. Listing and calling use the same set of tools and fields.
 * `tools/call` runs the action in serve as the command's call does, and
 * answers `{ data, error }` as `structuredContent`, with `isError` for any
 * error. Updates are not sent: an MCP client reads only the answer.
 *
 * The SDK's `Server` holds one transport at a time, and a stateless
 * transport takes one request, so each request gets its own of both.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
	CallToolRequestSchema,
	ErrorCode,
	ListToolsRequestSchema,
	McpError,
} from '@modelcontextprotocol/sdk/types.js';

import { ActionError, type Answer } from '../answer.js';
import { errorText } from './output.js';
import type { Program } from './program.js';
import { callAction } from './run.js';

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

/** The tool list is also the allowlist for direct calls. HTTP keeps the full schema. */
export function createMcp(program: Program, version: string) {
	const tools = program.mcp;
	return async (request: Request) => {
		const server = new Server(
			{ name: 'epicenter', version },
			{ capabilities: { tools: {} } },
		);
		// A program that did not load has no tools; say why rather than list none.
		server.setRequestHandler(ListToolsRequestSchema, () => {
			if (program.problem)
				throw new McpError(
					ErrorCode.InternalError,
					`${program.problem}\nFix it, then run: epicenter serve restart`,
				);
			return { tools: [...tools.values()].map((tool) => tool.listing) };
		});
		server.setRequestHandler(
			CallToolRequestSchema,
			async ({ params }, extra) => {
				const tool = tools.get(params.name);
				if (!tool) {
					const [app = '', action = ''] = params.name.split('_');
					return toolResult(
						ActionError.NotStarted({
							message: `${app} has no action ${JSON.stringify(action)} available through MCP`,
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
					program,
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
