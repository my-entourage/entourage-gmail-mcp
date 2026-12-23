import { google, gmail_v1 } from 'googleapis';
import { getAuthClient } from '../oauth.js';
import {
  SearchEmailsInputSchema,
  SearchEmailResult,
  ToolResponse,
  successResponse,
  errorResponse,
} from '../types.js';
import { getHeader, internalDateToISO } from '../gmail-client.js';

export const searchEmailsDefinition = {
  name: 'gmail_search_emails',
  description:
    'Search Gmail with query syntax. Supports Gmail search operators like from:, to:, subject:, after:, before:, has:attachment, etc.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      query: {
        type: 'string',
        description:
          'Gmail search query (same syntax as Gmail search box). Examples: "from:alice@example.com", "subject:meeting after:2024/01/01", "has:attachment"',
      },
      maxResults: {
        type: 'number',
        description: 'Maximum number of emails to return (1-100, default: 20)',
      },
    },
    required: ['query'],
  },
};

// For dependency injection in tests
export interface GmailClientInterface {
  users: {
    messages: {
      list: (params: gmail_v1.Params$Resource$Users$Messages$List) => Promise<{ data: gmail_v1.Schema$ListMessagesResponse }>;
      get: (params: gmail_v1.Params$Resource$Users$Messages$Get) => Promise<{ data: gmail_v1.Schema$Message }>;
    };
  };
}

// Internal implementation that accepts a gmail client
export async function searchEmailsWithClient(
  args: unknown,
  gmailClient: GmailClientInterface
): Promise<ToolResponse<SearchEmailResult[]>> {
  // Validate input
  const parseResult = SearchEmailsInputSchema.safeParse(args);
  if (!parseResult.success) {
    const errorMessage = parseResult.error.errors
      .map((e) => e.message)
      .join(', ');
    return errorResponse(`Invalid input: ${errorMessage}`);
  }

  const { query, maxResults } = parseResult.data;

  try {
    // Search for messages
    const listResponse = await gmailClient.users.messages.list({
      userId: 'me',
      q: query,
      maxResults: maxResults,
    });

    const messages = listResponse.data.messages || [];

    if (messages.length === 0) {
      return successResponse<SearchEmailResult[]>([]);
    }

    // Fetch details for each message
    const results: SearchEmailResult[] = [];

    for (const msg of messages) {
      if (!msg.id) continue;

      const messageResponse = await gmailClient.users.messages.get({
        userId: 'me',
        id: msg.id,
        format: 'metadata',
        metadataHeaders: ['From', 'Subject', 'Date'],
      });

      const message = messageResponse.data;

      const result: SearchEmailResult = {
        id: message.id || '',
        threadId: message.threadId || '',
        from: getHeader(message, 'From'),
        subject: getHeader(message, 'Subject'),
        date: internalDateToISO(message.internalDate),
        snippet: message.snippet || '',
      };

      // Only include labels if present
      if (message.labelIds && message.labelIds.length > 0) {
        result.labels = message.labelIds;
      }

      results.push(result);
    }

    return successResponse(results);
  } catch (error: unknown) {
    return handleGmailError(error);
  }
}

// Main entry point that creates the gmail client
export async function searchEmails(
  args: unknown
): Promise<ToolResponse<SearchEmailResult[]>> {
  try {
    const auth = await getAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });
    return searchEmailsWithClient(args, gmail);
  } catch (error: unknown) {
    return handleGmailError(error);
  }
}

function handleGmailError(error: unknown): ToolResponse<never> {
  const err = error as { code?: number; message?: string };

  if (err.code === 401) {
    return errorResponse(
      'Gmail authentication failed or expired. Please re-authenticate by running: entourage-gmail-mcp auth'
    );
  }

  if (err.code === 403) {
    return errorResponse(
      `Gmail permission denied. Ensure the app has gmail.readonly permission. Try re-authenticating: entourage-gmail-mcp auth. Google said: ${err.message || 'no details'}`
    );
  }

  if (err.code === 429) {
    return errorResponse(
      'Gmail rate limit exceeded. Please try again in a few minutes.'
    );
  }

  if (err.code === 400) {
    return errorResponse(
      `Invalid search query: ${err.message || 'Please check your query syntax.'}`
    );
  }

  return errorResponse(
    `Gmail API error: ${err.message || 'Unknown error occurred'}`
  );
}

// Export for MCP server registration
export const searchEmailsTool = {
  definition: searchEmailsDefinition,
  handler: searchEmails,
};
