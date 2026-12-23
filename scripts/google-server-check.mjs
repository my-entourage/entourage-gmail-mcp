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

// The main address, then Google's fallback for apps that cannot show its approval prompts.
const ADDRESSES = ['https://gmailmcp.googleapis.com/mcp/v1', 'https://gmailmcp.googleapis.com/mcp/v1self'];

let failed = 0;
function report({ status, label, detail }) {
  if (status === 'fail') failed += 1;
  console.log(`${status.toUpperCase()}  ${label}: ${detail}`);
}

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

  for (const url of ADDRESSES) {
    console.log(`\n${url}`);
    for (const result of await checkGmailServer({ url, accessToken })) report(result);
  }
} catch (error) {
  report({ status: 'fail', label: 'Setup', detail: error.message });
}
console.log(failed ? `\n${failed} check(s) failed.` : "\nAll checks passed through Google's own Gmail server.");
process.exit(failed ? 1 : 0);
