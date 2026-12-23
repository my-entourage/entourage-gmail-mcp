import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// oauth.ts works out its file paths from the home directory at import time,
// so every test gets a throwaway home and a fresh copy of the module.
let home: string;

async function loadOAuth(credentials: object) {
  writeFileSync(
    join(home, '.entourage', 'gmail-credentials.json'),
    JSON.stringify(credentials)
  );
  vi.resetModules();
  return import('../src/oauth.js');
}

function redirectUriOf(authUrl: string): string | null {
  return new URL(authUrl).searchParams.get('redirect_uri');
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'gmail-oauth-'));
  mkdirSync(join(home, '.entourage'));
  vi.stubEnv('HOME', home);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

describe('OAuth redirect address', () => {
  it('sends Desktop-app sign-ins to the port and path the CLI listens on', async () => {
    // This is what Google Cloud Console puts in a Desktop-app download.
    const oauth = await loadOAuth({
      installed: {
        client_id: 'id',
        client_secret: 'secret',
        redirect_uris: ['http://localhost'],
      },
    });

    const url = oauth.generateAuthUrl(oauth.createOAuth2Client());

    expect(redirectUriOf(url)).toBe('http://localhost:3000/oauth2callback');
  });

  it('keeps the registered address for Web-app credentials', async () => {
    const oauth = await loadOAuth({
      web: {
        client_id: 'id',
        client_secret: 'secret',
        redirect_uris: ['https://example.com/oauth2callback'],
      },
    });

    const url = oauth.generateAuthUrl(oauth.createOAuth2Client());

    expect(redirectUriOf(url)).toBe('https://example.com/oauth2callback');
  });
});

describe('saved token', () => {
  it('is readable only by the current user', async () => {
    const oauth = await loadOAuth({ installed: { client_id: 'id' } });

    oauth.saveToken({ refresh_token: 'fake' });

    expect(statSync(oauth.getTokenPath()).mode & 0o777).toBe(0o600);
  });
});
