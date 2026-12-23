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

  it('fails when a thread comes back without any text', async () => {
    const results = await run({ threads: [{ id: 't1', body: '' }] });

    expect(failures(results).map((r) => r.label)).toContain('Read thread 1 of 1');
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

    expect(failures(results)[0].detail).toContain('Quota exceeded');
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
    expect(failures(results)[0].detail).not.toMatch(/NOISE|tools/);
  });

  it("passes on Google's own reason for a refusal when there is one", async () => {
    const results = await run({ refuse: { status: 403, at: 'tools/call' } });

    expect(failures(results)[0].detail).toContain('HTTP 403');
    expect(failures(results)[0].detail).toContain('Request had invalid authentication credentials.');
  });
});
