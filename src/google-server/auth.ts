import { randomBytes } from 'crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { google } from 'googleapis';

// Google's Gmail MCP server needs its own OAuth client, marked "Use this client
// for an AI-powered agent", so these files sit beside the direct-API ones.
const CONFIG_DIR = join(homedir(), '.entourage');
export const CLIENT_PATH = join(CONFIG_DIR, 'google-agent-client.json');
export const TOKEN_PATH = join(CONFIG_DIR, 'google-agent-token.json');

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;
export type Tokens = Parameters<OAuth2Client['setCredentials']>[0];

function writePrivate(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), { mode: 0o600 });
  chmodSync(path, 0o600); // covers a file that already existed
}

// Node's own JSON errors quote the file, which here would print a secret.
function readJson(path: string) {
  const text = readFileSync(path, 'utf-8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
}

function readClientFile(path: string) {
  const file = readJson(path);
  if (!file.installed?.client_id) {
    throw new Error(
      'This is not a Desktop app client file. In Google Cloud Console, create a client of type "Desktop app" with "Use this client for an AI-powered agent" selected, and download its JSON.'
    );
  }
  return file;
}

export function importClientFile(from: string, to = CLIENT_PATH): void {
  writePrivate(to, readClientFile(from));
}

export function createClient(path = CLIENT_PATH): OAuth2Client {
  const { client_id, client_secret } = readClientFile(path).installed;
  return new google.auth.OAuth2(client_id, client_secret);
}

export function saveTokens(tokens: Tokens, path = TOKEN_PATH): void {
  writePrivate(path, tokens);
}

export function loadTokens(path = TOKEN_PATH): Tokens | undefined {
  return existsSync(path) ? readJson(path) : undefined;
}

// Opens a one-time local address, sends the user to Google, and trades the
// code that comes back for tokens.
export async function signIn(
  client: OAuth2Client,
  { onLink, timeoutMs = 5 * 60 * 1000 }: { onLink: (url: string) => unknown; timeoutMs?: number }
): Promise<Tokens> {
  const state = randomBytes(32).toString('base64url');
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const http = createServer();
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', resolve);
  });
  const redirectUri = `http://127.0.0.1:${(http.address() as AddressInfo).port}/callback`;

  let timer: NodeJS.Timeout | undefined;
  try {
    const code = await new Promise<string>((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('No sign-in in time. Run this again when ready.')),
        timeoutMs
      );
      http.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', redirectUri);
        if (url.pathname !== '/callback') {
          res.writeHead(404).end();
          return;
        }
        const reply = url.searchParams;
        let problem = '';
        if (reply.get('state') !== state) problem = 'The reply did not match this sign-in.';
        else if (reply.get('error')) problem = `Google said: ${reply.get('error')}`;
        else if (!reply.get('code')) problem = 'Google sent no sign-in code.';
        res.writeHead(problem ? 400 : 200, { 'content-type': 'text/plain', connection: 'close' });
        res.end(
          problem
            ? 'Sign-in failed. Go back to the terminal.'
            : 'Almost done. Close this tab and go back to the terminal.'
        );
        if (problem) reject(new Error(problem));
        else resolve(reply.get('code')!);
      });
      Promise.resolve(
        onLink(
          client.generateAuthUrl({
            access_type: 'offline',
            prompt: 'consent', // makes Google issue a refresh token every time
            scope: [SCOPE],
            state,
            redirect_uri: redirectUri,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256' as never,
          })
        )
      ).catch(reject);
    });
    const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
    if (!tokens.scope?.split(' ').includes(SCOPE)) {
      throw new Error('Gmail read access was not granted. Sign in again and allow it.');
    }
    if (!tokens.refresh_token) throw new Error('Google sent no refresh token.');
    return tokens;
  } finally {
    clearTimeout(timer);
    http.close();
  }
}

// Always asks Google for a fresh token, so a pass proves the sign-in lasts
// longer than the first hour.
export async function refreshAccess(client: OAuth2Client, tokens: Tokens): Promise<string> {
  client.setCredentials({ refresh_token: tokens.refresh_token });
  try {
    const { credentials } = await client.refreshAccessToken();
    if (!credentials.access_token) throw new Error('no access token returned');
    return credentials.access_token;
  } catch (error) {
    throw new Error(
      `Google did not renew the sign-in (${(error as Error).message}). If this keeps happening, run: npm run google-check -- --sign-in`
    );
  }
}
