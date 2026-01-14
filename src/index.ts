import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { searchEmailsTool } from './tools/search-emails.js';
import { readEmailTool } from './tools/read-email.js';
import { listLabelsTool } from './tools/list-labels.js';

const server = new Server(
  {
    name: 'entourage-gmail-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Register tools list handler
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      searchEmailsTool.definition,
      readEmailTool.definition,
      listLabelsTool.definition,
    ],
  };
});

// Register tool call handler
server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case 'gmail_search_emails': {
      const result = await searchEmailsTool.handler(args);
      return {
        content: result.content,
        isError: result.isError,
      };
    }

    case 'gmail_read_email': {
      const result = await readEmailTool.handler(args);
      return {
        content: result.content,
        isError: result.isError,
      };
    }

    case 'gmail_list_labels': {
      const result = await listLabelsTool.handler(args);
      return {
        content: result.content,
        isError: result.isError,
      };
    }

    default:
      return {
        content: [
          {
            type: 'text',
            text: `Unknown tool: ${name}. Available tools: gmail_search_emails, gmail_read_email, gmail_list_labels`,
          },
        ],
        isError: true,
      };
  }
});

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error('Server error:', error);
  process.exit(1);
});
