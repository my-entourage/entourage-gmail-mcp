import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

export interface CheckResult {
  status: 'pass' | 'fail' | 'info';
  label: string;
  detail: string;
}

interface Thread {
  id?: string;
  messages?: { sender?: string; plaintextBody?: string; attachments?: unknown[] }[];
}

interface SearchReply {
  threads?: Thread[];
  omittedContent?: { omittedReasonCounts?: { reason?: string; omittedCount?: number }[] };
}

const READ_TOOLS = ['search_threads', 'get_thread'];

// An error while reading a message could quote that message, so for those only
// these words are repeated.
const SAFE_WORDS =
  /permission|scope|quota|rate limit|approval|confirmation|not found|invalid|credential|disabled|unavailable|internal|timed out/gi;

function safeText(text: string, mayQuoteMail: boolean): string {
  if (!mayQuoteMail) return text.slice(0, 300);
  const words = [...new Set(text.toLowerCase().match(SAFE_WORDS) ?? [])];
  return `${text.length} characters, not shown because they could quote mail; mentions: ${words.join(', ') || 'nothing known'}`;
}

// Google sends refusals as normal MCP replies with an error status. Some carry a
// reason; others carry the whole tool list, which says nothing useful.
function refusalReason(message: string): string {
  try {
    const reply = JSON.parse(message.slice(message.indexOf('{')));
    return String(reply.error?.message ?? reply.result?.content?.[0]?.text ?? '');
  } catch {
    return '';
  }
}

// Marks a message this file wrote itself, which is safe to print as it is.
class CheckError extends Error {}

function explain(error: unknown, mayQuoteMail: boolean): string {
  if (error instanceof CheckError) return error.message;
  if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403)) {
    const reason = refusalReason(error.message);
    return (
      `Google refused this sign-in (HTTP ${error.code}). In the client's Google Cloud project, check that ` +
      '"Use this client for an AI-powered agent" is selected, and that both the Gmail API and the Gmail MCP API are enabled.' +
      (reason && ` Google said: ${safeText(reason, mayQuoteMail)}`)
    );
  }
  const { message, code, cause } = error as Error & { code?: unknown; cause?: { code?: string } };
  if (message === 'fetch failed') return `Could not reach Google (${cause?.code ?? 'network error'}).`;
  return `${code === undefined ? '' : `error ${code}: `}${safeText(message, mayQuoteMail)}`;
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
  const add = (status: CheckResult['status'], label: string, detail: string) =>
    results.push({ status, label, detail });
  const passIf = (ok: boolean) => (ok ? 'pass' : 'fail');

  const client = new Client({ name: 'google-gmail-check', version: '1.0.0' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const started = Date.now();
    // Not client.callTool: that rejects a readable reply that does not follow the
    // tool's published format, and this check is about whether mail can be read.
    const result = await client.request(
      { method: 'tools/call', params: { name, arguments: args } },
      CallToolResultSchema
    );
    const text = result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
    if (result.isError) {
      throw new CheckError(`${name} was refused. Google said: ${safeText(text, name === 'get_thread')}`);
    }
    let value: unknown = result.structuredContent;
    try {
      value ??= JSON.parse(text);
    } catch {
      const parts = result.content.map((part) => part.type).join(', ') || 'none';
      throw new CheckError(
        `${name} sent an unexpected reply: parts: ${parts}; ${text.length} characters that are not JSON; no structured content`
      );
    }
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
      passIf(missing.length === 0),
      step,
      missing.length
        ? `missing tools: ${missing.join(', ')}`
        : `${tools.length} tools offered, both read tools present`
    );
    if (missing.length) {
      await client.close();
      return results;
    }

    step = 'Search inbox';
    const search = await call('search_threads', {
      query: 'in:inbox',
      pageSize: threadLimit,
      view: 'THREAD_VIEW_IDS_ONLY',
    });
    const found = search.value as SearchReply;
    const threads = (found.threads ?? []).slice(0, threadLimit);
    add(passIf(threads.length > 0), step, `${threads.length} threads returned in ${search.ms} ms`);
    const heldBack = found.omittedContent?.omittedReasonCounts ?? [];
    if (heldBack.length) {
      const counts = heldBack.map((o) => `${o.omittedCount} ${o.reason}`).join(', ');
      add('info', 'Held back', `Google left matching threads out of the search: ${counts}`);
    }

    let totalChars = 0;
    let threadsRead = 0;
    for (const [i, { id }] of threads.entries()) {
      const label = `Read thread ${i + 1} of ${threads.length}`;
      try {
        const read = await call('get_thread', { threadId: id });
        const thread = read.value as Thread;
        const messages = thread.messages ?? [];
        const chars = messages.reduce((sum, m) => sum + (m.plaintextBody?.length ?? 0), 0);
        const files = messages.reduce((sum, m) => sum + (m.attachments?.length ?? 0), 0);
        const ok = thread.id === id && messages.length > 0;
        if (ok) {
          threadsRead += 1;
          totalChars += chars;
        }
        add(
          passIf(ok),
          label,
          `${messages.length} messages, ${chars} text chars, ${files} attachments, ${read.ms} ms`
        );
      } catch (error) {
        add('fail', label, explain(error, true));
      }
    }
    // An email can be only an attachment, so text is judged across all of them.
    if (threadsRead) add(passIf(totalChars > 0), 'Message text', `${totalChars} characters in total`);
  } catch (error) {
    add('fail', step, explain(error, false));
    await client.close();
    return results;
  }

  // Google's pages do not say whether personal accounts are served.
  try {
    const sent = await call('search_threads', {
      query: 'in:sent',
      pageSize: 1,
      view: 'THREAD_VIEW_METADATA_ONLY',
    });
    const senders = ((sent.value as SearchReply).threads ?? []).flatMap((t) =>
      (t.messages ?? []).map((m) => m.sender ?? '')
    );
    const personal = senders.some((s) => /@(gmail|googlemail)\.com>?$/i.test(s));
    add(
      'info',
      'Account type',
      personal
        ? 'a recent sent thread includes a personal gmail.com address'
        : 'unclear, no gmail.com sender in the latest sent thread'
    );
  } catch (error) {
    add('info', 'Account type', `could not tell. ${explain(error, false)}`);
  } finally {
    await client.close();
  }
  return results;
}
