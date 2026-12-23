#!/usr/bin/env node
// Checks that one mailbox can be read through Google's own Gmail MCP server.
// Read-only. Prints counts and sizes only, never senders, subjects or text.
//
//   npm run google-check -- --client <file>  first run: use this downloaded client file
//   npm run google-check                     later runs
//   npm run google-check -- --sign-in        sign in again
//   npm run google-check -- --no-open        print the sign-in link instead of opening it

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  CLIENT_PATH,
  createClient,
  importClientFile,
  loadTokens,
  refreshAccess,
  saveTokens,
  signIn,
} from '../dist/google-server/auth.js';
import { checkGmailServer } from '../dist/google-server/check.js';

const ADDRESSES = [
  { name: 'Main address', url: 'https://gmailmcp.googleapis.com/mcp/v1' },
  {
    name: 'Fallback address (for apps that cannot show approval prompts; may leave out mail that needs approval)',
    url: 'https://gmailmcp.googleapis.com/mcp/v1self',
  },
];

function report({ status, label, detail }) {
  console.log(`${status.toUpperCase()}  ${label}: ${detail}`);
}
let working = 0;

try {
  const { values } = parseArgs({
    options: {
      client: { type: 'string' },
      'sign-in': { type: 'boolean' },
      'no-open': { type: 'boolean' },
    },
  });
  if (values.client) importClientFile(values.client);
  if (!existsSync(CLIENT_PATH)) {
    throw new Error('No Google client file yet. Run: npm run google-check -- --client <downloaded file>');
  }

  const client = createClient();
  // A new client file makes an older sign-in useless.
  let tokens = values['sign-in'] || values.client ? undefined : loadTokens();
  if (!tokens) {
    tokens = await signIn(client, {
      onLink: (url) => {
        console.log(`Sign in with Google (waiting up to 5 minutes):\n\n${url}\n`);
        if (process.platform === 'darwin' && !values['no-open']) {
          spawn('open', [url], { stdio: 'ignore' });
        }
      },
    });
    saveTokens(tokens);
  }
  const accessToken = await refreshAccess(client, tokens);
  report({ status: 'pass', label: 'Sign-in', detail: 'read-only access granted, and Google renewed it' });

  const verdicts = [];
  for (const { name, url } of ADDRESSES) {
    console.log(`\n${name}\n${url}`);
    const results = await checkGmailServer({ url, accessToken });
    results.forEach(report);
    const failed = results.filter((result) => result.status === 'fail').length;
    if (!failed) working += 1;
    verdicts.push(`${failed ? `NO, ${failed} check(s) failed` : 'YES'}  ${url}`);
  }
  console.log(`\nMail readable through Google's own server?\n${verdicts.join('\n')}`);
} catch (error) {
  report({ status: 'fail', label: 'Setup', detail: error.message });
}
// One working address is enough for an app to read mail.
process.exit(working ? 0 : 1);
