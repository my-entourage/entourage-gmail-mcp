import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export interface CheckResult {
  status: 'pass' | 'fail' | 'info';
  label: string;
  detail: string;
}

interface Thread {
  id?: string;
  messages?: { sender?: string; plaintextBody?: string; attachments?: unknown[] }[];
}

const READ_TOOLS = ['search_threads', 'get_thread'];

// Google sends refusals as normal MCP replies with an error status. Some carry a
// reason; others carry the whole tool list, which says nothing useful.
function refusalReason(message: string): string {
  try {
    const reply = JSON.parse(message.slice(message.indexOf('{')));
    const reason = reply.error?.message ?? reply.result?.content?.[0]?.text;
    return reason ? ` Google said: ${String(reason).slice(0, 300)}` : '';
  } catch {
    return '';
  }
}

function explain(error: unknown): string {
  if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403)) {
    return (
      `Google refused this sign-in (HTTP ${error.code}). In Google Cloud Console, open the client ` +
      'and check that "Use this client for an AI-powered agent" is selected, and that the Gmail MCP API is enabled.' +
      refusalReason(error.message)
    );
  }
  return (error as Error).message.slice(0, 500);
}

// Reads a few inbox threads through Google's Gmail MCP server. Calls only the
// two read tools, and reports counts and sizes, never mail content.
export async function checkGmailServer({
  url,
  accessToken,
  threadLimit = 3,
}: {
  url: string;
  accessToken: string;
  threadLimit?: number;
}): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const add = (ok: boolean, label: string, detail: string) =>
    results.push({ status: ok ? 'pass' : 'fail', label, detail });

  const client = new Client({ name: 'google-gmail-check', version: '1.0.0' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const started = Date.now();
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text?: string }[] | undefined)?.find(
      (part) => part.type === 'text'
    )?.text;
    if (result.isError) throw new Error(`${name} was refused. Google said: ${text}`);
    const value = result.structuredContent ?? JSON.parse(text ?? '{}');
    return { value, ms: Date.now() - started };
  };

  let step = 'Connect';
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
      })
    );
    const { tools } = await client.listTools();
    const missing = READ_TOOLS.filter((name) => !tools.some((tool) => tool.name === name));
    add(
      missing.length === 0,
      'Connect',
      missing.length ? `missing tools: ${missing.join(', ')}` : `${tools.length} tools offered, both read tools present`
    );
    if (missing.length) return results;

    step = 'Search inbox';
    const search = await call('search_threads', {
      query: 'in:inbox',
      pageSize: threadLimit,
      view: 'THREAD_VIEW_IDS_ONLY',
    });
    const threads = ((search.value as { threads?: Thread[] }).threads ?? []).slice(0, threadLimit);
    add(threads.length > 0, step, `${threads.length} threads returned in ${search.ms} ms`);

    for (const [i, { id }] of threads.entries()) {
      step = `Read thread ${i + 1} of ${threads.length}`;
      const read = await call('get_thread', { threadId: id });
      const thread = read.value as Thread;
      const messages = thread.messages ?? [];
      const chars = messages.reduce((sum, m) => sum + (m.plaintextBody?.length ?? 0), 0);
      const files = messages.reduce((sum, m) => sum + (m.attachments?.length ?? 0), 0);
      add(
        thread.id === id && chars > 0,
        step,
        `${messages.length} messages, ${chars} text chars, ${files} attachments, ${read.ms} ms`
      );
    }

    // Google's pages do not say whether personal accounts are served.
    step = 'Account type';
    const sent = await call('search_threads', {
      query: 'in:sent',
      pageSize: 1,
      view: 'THREAD_VIEW_METADATA_ONLY',
    });
    const senders = ((sent.value as { threads?: Thread[] }).threads ?? []).flatMap((t) =>
      (t.messages ?? []).map((m) => m.sender ?? '')
    );
    const personal = senders.some((s) => /@(gmail|googlemail)\.com>?$/i.test(s));
    results.push({
      status: 'info',
      label: step,
      detail: personal
        ? 'a recent sent thread includes a personal gmail.com address'
        : 'unclear, no gmail.com sender in the latest sent thread',
    });
  } catch (error) {
    add(false, step, explain(error));
  } finally {
    await client.close();
  }
  return results;
}
