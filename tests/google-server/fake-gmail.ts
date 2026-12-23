import { readFileSync } from 'fs';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

// The two read tools exactly as Google lists them (copied 2026-12-23, descriptions removed).
const GOOGLE_TOOLS: { name: string }[] = JSON.parse(
  readFileSync(new URL('./google-tools.json', import.meta.url), 'utf-8')
);

export interface FakeOptions {
  threads?: { id: string; body: string; attachments?: number }[];
  sentFrom?: string;
  withoutTools?: string[];
  searchError?: string;
  sentError?: string;
  readError?: { id: string; text: string };
  rawRead?: string;
  readCrash?: string;
  omitted?: { reason: string; omittedCount: number }[];
  refuse?: { status: number; at: 'tools/list' | 'tools/call' };
  structured?: boolean;
  wrongThread?: boolean;
}

// A stand-in for Google's Gmail MCP server: real MCP over real HTTP, made-up mail.
export async function startFakeGmail(options: FakeOptions = {}) {
  const threads = options.threads ?? [
    { id: 't1', body: 'SECRET BODY one', attachments: 1 },
    { id: 't2', body: 'SECRET BODY two' },
  ];
  const requests: { path: string; auth?: string; tool?: string; args?: Record<string, unknown> }[] = [];

  function buildServer() {
    const server = new McpServer({ name: 'fake-gmail', version: '1.0.0' });
    const json = (value: object) =>
      options.structured
        ? { content: [], structuredContent: value as Record<string, unknown> }
        : { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
    const include = (name: string) => !options.withoutTools?.includes(name);
    if (include('search_threads')) {
      server.tool(
        'search_threads',
        { query: z.string().optional(), pageSize: z.number().optional(), view: z.string().optional() },
        async ({ query, pageSize }) => {
          if (options.searchError) {
            return { isError: true, content: [{ type: 'text', text: options.searchError }] };
          }
          if (query === 'in:sent') {
            if (options.sentError) {
              return { isError: true, content: [{ type: 'text', text: options.sentError }] };
            }
            return json({ threads: options.sentFrom ? [{ id: 's1', messages: [{ sender: options.sentFrom }] }] : [] });
          }
          return json({
            threads: threads.slice(0, pageSize).map(({ id }) => ({ id })),
            ...(options.omitted && { omittedContent: { omittedReasonCounts: options.omitted } }),
          });
        }
      );
    }
    if (include('get_thread')) {
      server.tool('get_thread', { threadId: z.string() }, async ({ threadId }) => {
        if (options.readError?.id === threadId) {
          return { isError: true, content: [{ type: 'text', text: options.readError.text }] };
        }
        if (options.rawRead) return { content: [{ type: 'text', text: options.rawRead }] };
        const found = threads.find(({ id }) => id === threadId)!;
        return json({
          id: options.wrongThread ? 'other' : found.id,
          messages: [
            {
              subject: 'SECRET SUBJECT',
              sender: 'secret-sender@example.com',
              plaintextBody: found.body,
              attachments: Array.from({ length: found.attachments ?? 0 }, () => ({})),
            },
          ],
        });
      });
    }
    server.tool('send_message', {}, async () => json({}));
    return server;
  }

  const http: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({
      path: req.url!,
      auth: req.headers.authorization,
      tool: body?.params?.name,
      args: body?.params?.arguments,
    });
    if (options.refuse && body?.method === options.refuse.at) {
      // Google's real refusals (seen 2026-12-23) are normal MCP replies sent with
      // an error status: the whole tool list, or the reason as a tool result.
      const result =
        body.method === 'tools/list'
          ? { tools: [{ name: 'create_draft', description: 'NOISE' }] }
          : { isError: true, content: [{ type: 'text', text: 'Request had invalid authentication credentials.' }] };
      res.writeHead(options.refuse.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
      return;
    }
    if (options.readCrash && body?.params?.name === 'get_thread') {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(options.readCrash);
      return;
    }
    if (body?.method === 'tools/list') {
      const tools = GOOGLE_TOOLS.filter(({ name }) => !options.withoutTools?.includes(name));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools } }));
      return;
    }
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}
