import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

export interface FakeOptions {
  threads?: { id: string; body: string; attachments?: number }[];
  sentFrom?: string;
  withoutTools?: string[];
  searchError?: string;
  status?: number;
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
    const json = (value: unknown) => ({
      content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    });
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
            return json({ threads: options.sentFrom ? [{ id: 's1', messages: [{ sender: options.sentFrom }] }] : [] });
          }
          return json({ threads: threads.slice(0, pageSize).map(({ id }) => ({ id })) });
        }
      );
    }
    if (include('get_thread')) {
      server.tool('get_thread', { threadId: z.string() }, async ({ threadId }) => {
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
    if (options.status) {
      res.writeHead(options.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid token' } }));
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
