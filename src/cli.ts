#!/usr/bin/env node

import { createServer } from 'http';
import { parse as parseUrl } from 'url';
import { existsSync, readFileSync } from 'fs';
import {
  CALLBACK_PATH,
  CALLBACK_PORT,
  createOAuth2Client,
  generateAuthUrl,
  exchangeCodeForToken,
  getCredentialsPath,
  getTokenPath,
} from './oauth.js';

const args = process.argv.slice(2);
const command = args[0];

async function handleAuth() {
  console.log('Gmail MCP Server - Authentication\n');

  // Check for credentials file
  const credentialsPath = getCredentialsPath();
  if (!existsSync(credentialsPath)) {
    console.error('Error: Gmail credentials not found.');
    console.error(`\nPlease download OAuth credentials from Google Cloud Console and save to:`);
    console.error(`  ${credentialsPath}\n`);
    console.error('Steps:');
    console.error('  1. Go to https://console.cloud.google.com/');
    console.error('  2. Create or select a project');
    console.error('  3. Enable the Gmail API');
    console.error('  4. Go to APIs & Services > Credentials');
    console.error('  5. Create OAuth 2.0 Client ID (Desktop app type)');
    console.error('  6. Download the JSON file');
    console.error(`  7. Save it as: ${credentialsPath}`);
    process.exit(1);
  }

  // Check if already authenticated
  const tokenPath = getTokenPath();
  if (existsSync(tokenPath)) {
    console.log('Already authenticated. Token found at:');
    console.log(`  ${tokenPath}\n`);
    console.log('To re-authenticate, delete the token file and run this command again.');
    return;
  }

  try {
    const oauth2Client = createOAuth2Client();
    const authUrl = generateAuthUrl(oauth2Client);

    console.log('Please open this URL in your browser to authorize the application:\n');
    console.log(`  ${authUrl}\n`);
    console.log('Waiting for authorization...\n');

    // Start local server to receive OAuth callback
    const server = createServer(async (req, res) => {
      try {
        const urlParts = parseUrl(req.url || '', true);

        if (urlParts.pathname === CALLBACK_PATH) {
          const code = urlParts.query.code as string;

          if (code) {
            await exchangeCodeForToken(oauth2Client, code);

            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(`
              <html>
                <body style="font-family: sans-serif; text-align: center; padding-top: 50px;">
                  <h1>Authentication Successful!</h1>
                  <p>You can close this window and return to the terminal.</p>
                </body>
              </html>
            `);

            console.log('Authentication successful!');
            console.log(`Token saved to: ${tokenPath}\n`);
            console.log('You can now use the Gmail MCP server.');

            // Give time for response to be sent
            setTimeout(() => {
              server.close();
              process.exit(0);
            }, 1000);
          } else {
            const reason = urlParts.query.error || 'no authorization code';
            console.error(`Google did not grant access: ${reason}`);
            res.writeHead(400, { 'Content-Type': 'text/plain' });
            res.end('Access was not granted. See the terminal for the reason.');
          }
        } else {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not found');
        }
      } catch (error) {
        console.error('Error during authentication:', error);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Authentication failed');
        server.close();
        process.exit(1);
      }
    });

    server.listen(CALLBACK_PORT, () => {
      console.log(`Local server started on http://localhost:${CALLBACK_PORT}`);
    });

    // Handle server errors
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Error: Port ${CALLBACK_PORT} is already in use.`);
        console.error('Please close any other applications using this port and try again.');
      } else {
        console.error('Server error:', err.message);
      }
      process.exit(1);
    });
  } catch (error) {
    console.error('Authentication error:', error);
    process.exit(1);
  }
}

function showHelp() {
  console.log(`
Gmail MCP Server - Privacy-first Gmail access for Entourage

Usage:
  entourage-gmail-mcp [command]

Commands:
  auth       Authenticate with Gmail (opens browser)
  help       Show this help message

Without a command, the server starts in MCP mode for use with Claude.

Setup:
  1. Download OAuth credentials from Google Cloud Console
  2. Save to: ~/.entourage/gmail-credentials.json
  3. Run: entourage-gmail-mcp auth
  4. Add to ~/.claude.json or project .mcp.json:

     {
       "mcpServers": {
         "gmail": {
           "type": "stdio",
           "command": "npx",
           "args": ["-y", "entourage-gmail-mcp"]
         }
       }
     }

Available MCP Tools:
  gmail_search_emails  Search Gmail with query syntax
  gmail_read_email     Get full email content by message ID
  gmail_list_labels    List available Gmail labels
`);
}

async function main() {
  switch (command) {
    case 'auth':
      await handleAuth();
      break;

    case 'help':
    case '--help':
    case '-h':
      showHelp();
      break;

    case undefined:
      // No command - start MCP server
      // Import and run the server
      await import('./index.js');
      break;

    default:
      console.error(`Unknown command: ${command}`);
      console.error('Run "entourage-gmail-mcp help" for usage information.');
      process.exit(1);
  }
}

main().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});
