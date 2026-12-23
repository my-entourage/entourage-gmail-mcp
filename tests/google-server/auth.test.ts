import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_PATH,
  TOKEN_PATH,
  createClient,
  importClientFile,
  refreshAccess,
  saveTokens,
  signIn,
} from '../../src/google-server/auth.js';

const DESKTOP = { installed: { client_id: 'id', client_secret: 'shh', redirect_uris: ['http://localhost'] } };
const READONLY = 'https://www.googleapis.com/auth/gmail.readonly';
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'google-server-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function clientFile(content: unknown = DESKTOP) {
  const path = join(dir, 'client.json');
  writeFileSync(path, JSON.stringify(content));
  return path;
}

// Plays the browser: gets the sign-in link, then calls back with these values.
async function signInWith(reply: (auth: URL) => Record<string, string>, scope = READONLY) {
  const client = createClient(clientFile());
  const getToken = vi
    .spyOn(client, 'getToken')
    .mockImplementation(async () => ({ tokens: { refresh_token: 'r', access_token: 'a', scope }, res: null }));
  let link!: URL;
  let page!: Response;
  const tokens = signIn(client, {
    timeoutMs: 3000,
    onLink: async (url) => {
      link = new URL(url);
      const back = new URL(link.searchParams.get('redirect_uri')!);
      back.search = new URLSearchParams(reply(link)).toString();
      page = await fetch(back);
    },
  });
  return { tokens, getToken, link: () => link, page: () => page };
}
const approve = (auth: URL) => ({ code: 'c', state: auth.searchParams.get('state')! });

describe('sign-in', () => {
  it('asks for read-only access that lasts, protected by state and PKCE', async () => {
    const { tokens, getToken, link } = await signInWith(approve);
    await tokens;

    const params = link().searchParams;
    expect(params.get('scope')).toBe(READONLY);
    expect(params.get('access_type')).toBe('offline');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('state')!.length).toBeGreaterThanOrEqual(32);
    expect(new URL(params.get('redirect_uri')!).hostname).toBe('127.0.0.1');
    expect(getToken).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'c', codeVerifier: expect.any(String), redirect_uri: params.get('redirect_uri') })
    );
  });

  it('ignores a callback with the wrong state', async () => {
    const { tokens, getToken } = await signInWith(() => ({ code: 'c', state: 'forged' }));

    await expect(tokens).rejects.toThrow(/did not match/);
    expect(getToken).not.toHaveBeenCalled();
  });

  it('reports a declined sign-in', async () => {
    const { tokens } = await signInWith((auth) => ({ ...approve(auth), code: '', error: 'access_denied' }));

    await expect(tokens).rejects.toThrow(/access_denied/);
  });

  it('fails when Gmail access was left unticked', async () => {
    const { tokens } = await signInWith(approve, 'openid');

    await expect(tokens).rejects.toThrow(/read access/);
  });

  it('gives up when nobody signs in', async () => {
    const client = createClient(clientFile());

    await expect(signIn(client, { timeoutMs: 50, onLink: () => {} })).rejects.toThrow(/No sign-in/);
  });
});

describe('files', () => {
  it('keeps away from the files the older connector uses', () => {
    expect([CLIENT_PATH, TOKEN_PATH].map((path) => path.split('/').pop())).toEqual([
      'google-agent-client.json',
      'google-agent-token.json',
    ]);
  });

  it('never prints what is inside a broken client file', () => {
    const path = join(dir, 'secret.txt');
    writeFileSync(path, 'GOCSPX-fake');

    expect(() => createClient(path)).toThrow(/not valid JSON/);
    expect(() => createClient(path)).not.toThrow(/GOCSPX/);
  });

  it('copies the downloaded client file for the current user only', () => {
    const target = join(dir, 'config', 'google-agent-client.json');

    importClientFile(clientFile(), target);

    expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual(DESKTOP);
    expect(statSync(target).mode & 0o777).toBe(0o600);
  });

  it('refuses a file that is not a Desktop client, and saves nothing', () => {
    const target = join(dir, 'google-agent-client.json');

    expect(() => importClientFile(clientFile({ web: { client_id: 'id' } }), target)).toThrow(/Desktop.*AI-powered agent/);
    expect(existsSync(target)).toBe(false);
  });

  it('saves the sign-in for the current user only', () => {
    const target = join(dir, 'token.json');

    saveTokens({ refresh_token: 'r' }, target);

    expect(statSync(target).mode & 0o777).toBe(0o600);
  });
});

describe('refreshAccess', () => {
  it('gets a new access token instead of reusing the saved one', async () => {
    const client = createClient(clientFile());
    vi.spyOn(client, 'refreshAccessToken').mockImplementation(async () => ({
      credentials: { access_token: 'new' },
      res: null,
    }));

    expect(await refreshAccess(client, { refresh_token: 'r', access_token: 'old' })).toBe('new');
  });

  it('says to sign in again when Google ended the sign-in', async () => {
    const client = createClient(clientFile());
    vi.spyOn(client, 'refreshAccessToken').mockImplementation(async () => {
      throw new Error('invalid_grant');
    });

    await expect(refreshAccess(client, { refresh_token: 'r' })).rejects.toThrow('npm run google-check -- --sign-in');
  });
});
