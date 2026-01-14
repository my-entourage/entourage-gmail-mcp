import { google } from 'googleapis';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { homedir } from 'os';
import { join, dirname } from 'path';

const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];
const CONFIG_DIR = join(homedir(), '.entourage');
const TOKEN_PATH = join(CONFIG_DIR, 'gmail-token.json');
const CREDENTIALS_PATH = join(CONFIG_DIR, 'gmail-credentials.json');

export function getTokenPath(): string {
  return TOKEN_PATH;
}

export function getCredentialsPath(): string {
  return CREDENTIALS_PATH;
}

export function getScopes(): string[] {
  return [...SCOPES];
}

export async function getAuthClient() {
  if (!existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      'Gmail credentials not found. Please download OAuth credentials from Google Cloud Console and save to ~/.entourage/gmail-credentials.json. Then run: entourage-gmail-mcp auth'
    );
  }

  const credentialsContent = readFileSync(CREDENTIALS_PATH, 'utf-8');
  const credentials = JSON.parse(credentialsContent);

  // Handle both "installed" and "web" application types
  const config = credentials.installed || credentials.web;
  if (!config) {
    throw new Error(
      'Invalid credentials file format. Expected "installed" or "web" application credentials from Google Cloud Console.'
    );
  }

  const { client_id, client_secret, redirect_uris } = config;

  const oauth2Client = new google.auth.OAuth2(
    client_id,
    client_secret,
    redirect_uris?.[0] || 'http://localhost:3000/oauth2callback'
  );

  if (existsSync(TOKEN_PATH)) {
    const token = JSON.parse(readFileSync(TOKEN_PATH, 'utf-8'));
    oauth2Client.setCredentials(token);
    return oauth2Client;
  }

  throw new Error(
    'Gmail not authenticated. Run: entourage-gmail-mcp auth'
  );
}

export function saveToken(token: object): void {
  // Ensure config directory exists
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }
  writeFileSync(TOKEN_PATH, JSON.stringify(token, null, 2));
}

// OAuth2Client type
type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

export function generateAuthUrl(oauth2Client: OAuth2Client): string {
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent', // Force consent to ensure we get a refresh token
  });
}

export async function exchangeCodeForToken(
  oauth2Client: OAuth2Client,
  code: string
): Promise<void> {
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);
  saveToken(tokens);
}

export function createOAuth2Client() {
  if (!existsSync(CREDENTIALS_PATH)) {
    throw new Error(
      'Gmail credentials not found. Please download OAuth credentials from Google Cloud Console and save to ~/.entourage/gmail-credentials.json'
    );
  }

  const credentials = JSON.parse(readFileSync(CREDENTIALS_PATH, 'utf-8'));
  const config = credentials.installed || credentials.web;

  if (!config) {
    throw new Error(
      'Invalid credentials file format. Expected "installed" or "web" application credentials.'
    );
  }

  const { client_id, client_secret, redirect_uris } = config;

  return new google.auth.OAuth2(
    client_id,
    client_secret,
    redirect_uris?.[0] || 'http://localhost:3000/oauth2callback'
  );
}
