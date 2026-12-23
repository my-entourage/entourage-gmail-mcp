import { afterEach, describe, expect, it } from 'vitest';
import { checkGmailServer, type CheckResult } from '../../src/google-server/check.js';
import { startFakeGmail, type FakeOptions } from './fake-gmail.js';

let fake: Awaited<ReturnType<typeof startFakeGmail>>;

async function run(options: FakeOptions = {}): Promise<CheckResult[]> {
  fake = await startFakeGmail(options);
  return checkGmailServer({ url: `${fake.base}/mcp/v1`, accessToken: 'test-token' });
}
const failures = (results: CheckResult[]) => results.filter((r) => r.status === 'fail');

afterEach(() => fake.close());

describe('checkGmailServer', () => {
  it('passes when the server searches and reads mail', async () => {
    const results = await run();

    expect(failures(results)).toEqual([]);
    expect(results.filter((r) => r.label.startsWith('Read thread'))).toHaveLength(2);
    expect(fake.requests.every((r) => r.auth === 'Bearer test-token')).toBe(true);
  });

  it('never prints senders, subjects, message text or thread ids', async () => {
    const printed = JSON.stringify(await run({ sentFrom: 'someone@private-company.com' }));

    expect(printed).toContain('Read thread');
    expect(printed).not.toMatch(/SECRET|secret-sender|private-company|someone|"t1"/);
  });

  it('only calls the two read tools', async () => {
    await run();

    const called = new Set(fake.requests.map((r) => r.tool).filter(Boolean));
    expect(called).toEqual(new Set(['search_threads', 'get_thread']));
  });

  it('says which kind of account answered', async () => {
    const results = await run({ sentFrom: 'someone@gmail.com' });

    expect(results.find((r) => r.label === 'Account type')?.detail).toMatch(/personal/i);
  });

  it('fails when the inbox search returns nothing', async () => {
    expect(failures(await run({ threads: [] })).map((r) => r.label)).toContain('Search inbox');
  });

  it('fails when no thread has any text', async () => {
    const results = await run({ threads: [{ id: 't1', body: '' }] });

    expect(failures(results).map((r) => r.label)).toEqual(['Message text']);
  });

  it('accepts an attachment-only email when other mail has text', async () => {
    const results = await run({
      threads: [
        { id: 't1', body: '', attachments: 1 },
        { id: 't2', body: 'hello' },
      ],
    });

    expect(failures(results)).toEqual([]);
  });

  it('keeps going after a refused thread, without printing what it said', async () => {
    const results = await run({ readError: { id: 't1', text: 'Permission denied: SECRET mail' } });

    expect(failures(results).map((r) => r.label)).toEqual(['Read thread 1 of 2']);
    expect(failures(results)[0].detail).toMatch(/refused.*permission/);
    expect(results.find((r) => r.label === 'Read thread 2 of 2')?.status).toBe('pass');
    expect(JSON.stringify(results)).not.toContain('SECRET');
  });

  it('describes a reply it cannot parse without printing it', async () => {
    const results = await run({ rawRead: 'SECRET mail that is not JSON' });

    expect(failures(results)[0].detail).toMatch(/unexpected reply.*text/i);
    expect(JSON.stringify(results)).not.toContain('SECRET');
  });

  it('does not print the body of a server error while reading mail', async () => {
    const results = await run({ readCrash: 'Internal error near SECRET mail' });

    expect(failures(results)[0].detail).toMatch(/error 500.*internal/);
    expect(JSON.stringify(results)).not.toContain('SECRET');
  });

  it('says how much mail Google held back', async () => {
    const results = await run({ omitted: [{ reason: 'CONFIDENTIAL', omittedCount: 2 }] });

    expect(results.find((r) => r.label === 'Held back')).toMatchObject({
      status: 'info',
      detail: expect.stringContaining('2 CONFIDENTIAL'),
    });
  });

  it('does not fail when only the account type lookup fails', async () => {
    const results = await run({ sentError: 'Quota exceeded' });

    expect(failures(results)).toEqual([]);
    expect(results.find((r) => r.label === 'Account type')?.status).toBe('info');
  });

  it('says when Google could not be reached', async () => {
    fake = await startFakeGmail();
    await fake.close();
    const results = await checkGmailServer({ url: `${fake.base}/mcp/v1`, accessToken: 'x' });

    expect(failures(results)[0].detail).toMatch(/could not reach.*ECONNREFUSED/i);
  });

  it('fails when the server returns a different thread', async () => {
    expect(failures(await run({ wrongThread: true }))).not.toEqual([]);
  });

  it('fails when a read tool is missing', async () => {
    const results = await run({ withoutTools: ['get_thread'] });

    expect(failures(results)[0].detail).toContain('get_thread');
  });

  it('shows the reason when a tool call is refused', async () => {
    const results = await run({ searchError: 'Quota exceeded' });

    expect(failures(results)[0].detail).toMatch(/search_threads was refused.*Quota exceeded/);
  });

  it('reads replies sent as structured content', async () => {
    const results = await run({ structured: true });

    expect(failures(results)).toEqual([]);
    expect(results.filter((r) => r.label.startsWith('Read thread'))).toHaveLength(2);
  });

  it('points at the agent setting when the sign-in is refused', async () => {
    const results = await run({ refuse: { status: 401, at: 'tools/list' } });

    expect(failures(results)).toHaveLength(1);
    expect(failures(results)[0].detail).toContain('Use this client for an AI-powered agent');
    expect(failures(results)[0].detail).toContain('Gmail API and the Gmail MCP API');
    expect(failures(results)[0].detail).not.toMatch(/NOISE|tools/);
  });

  it("passes on Google's own reason for a refusal when there is one", async () => {
    const results = await run({ refuse: { status: 403, at: 'tools/call' } });

    expect(failures(results)[0].detail).toContain('HTTP 403');
    expect(failures(results)[0].detail).toContain('Request had invalid authentication credentials.');
  });
});
