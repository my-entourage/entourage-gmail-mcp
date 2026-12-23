#!/usr/bin/env node
// Checks the built server against a real mailbox: signs in if needed, then calls
// all three tools the way Claude does (MCP over stdio). Read-only. Prints counts
// and sizes only, never senders, subjects or message text.
//
//   npm run live-check               sign in (opens the browser) and check
//   npm run live-check -- --no-open  print the sign-in link instead

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getTokenPath } from '../dist/oauth.js';

const dist = (file) => fileURLToPath(new URL(`../dist/${file}`, import.meta.url));

function signIn() {
  return new Promise((resolve, reject) => {
    const auth = spawn(process.execPath, [dist('cli.js'), 'auth'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const timer = setTimeout(() => {
      auth.kill();
      reject(new Error('No sign-in after 5 minutes. Run this again when ready.'));
    }, 5 * 60 * 1000);
    let opened = false;
    auth.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
      const url = String(chunk).match(/https:\/\/accounts\.google\.com\S+/)?.[0];
      if (url && !opened && process.platform === 'darwin' && !process.argv.includes('--no-open')) {
        opened = true;
        spawn('open', [url], { stdio: 'ignore' });
      }
    });
    auth.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0 && existsSync(getTokenPath())) resolve();
      else reject(new Error('Sign-in did not finish.'));
    });
  });
}

let failed = 0;
function report(ok, label, detail) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${detail}`);
}

async function check() {
  const client = new Client({ name: 'live-check', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [dist('index.js')] })
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0].text;
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };

  try {
    const labels = await call('gmail_list_labels');
    report(labels.some((l) => l.id === 'INBOX'), 'List labels', `${labels.length} labels, inbox present`);

    const found = await call('gmail_search_emails', { query: 'in:inbox', maxResults: 5 });
    report(found.length > 0, 'Search inbox', `${found.length} emails returned`);

    for (const [i, { id }] of found.entries()) {
      const mail = await call('gmail_read_email', { messageId: id });
      const text = mail.body.text.length;
      const html = mail.body.html?.length ?? 0;
      report(
        mail.id === id && text + html > 0,
        `Read email ${i + 1} of ${found.length}`,
        `${text} text chars, ${html} HTML chars, ${mail.attachments?.length ?? 0} attachments`
      );
    }
  } catch (error) {
    report(false, 'Gmail call', error.message);
  } finally {
    await client.close();
  }
}

try {
  if (!existsSync(getTokenPath())) await signIn();
  await check();
} catch (error) {
  report(false, 'Sign-in', error.message);
}
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed on a real mailbox.');
process.exit(failed ? 1 : 0);
