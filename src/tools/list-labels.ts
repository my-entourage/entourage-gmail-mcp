import { google, gmail_v1 } from 'googleapis';
import { getAuthClient } from '../oauth.js';
import {
  ListLabelsInputSchema,
  GmailLabel,
  ToolResponse,
  successResponse,
  errorResponse,
} from '../types.js';

export const listLabelsDefinition = {
  name: 'gmail_list_labels',
  description:
    'List all Gmail labels available in the account. Returns both system labels (INBOX, SENT, etc.) and user-created labels.',
  inputSchema: {
    type: 'object' as const,
    properties: {},
    required: [],
  },
};

// For dependency injection in tests
export interface GmailClientInterface {
  users: {
    labels: {
      list: (params: gmail_v1.Params$Resource$Users$Labels$List) => Promise<{ data: gmail_v1.Schema$ListLabelsResponse }>;
    };
  };
}

// Internal implementation that accepts a gmail client
export async function listLabelsWithClient(
  args: unknown,
  gmailClient: GmailClientInterface
): Promise<ToolResponse<GmailLabel[]>> {
  // Validate input (empty object is valid)
  const parseResult = ListLabelsInputSchema.safeParse(args);
  if (!parseResult.success) {
    const errorMessage = parseResult.error.errors
      .map((e) => e.message)
      .join(', ');
    return errorResponse(`Invalid input: ${errorMessage}`);
  }

  try {
    const listResponse = await gmailClient.users.labels.list({
      userId: 'me',
    });

    const labels = listResponse.data.labels || [];

    const results: GmailLabel[] = labels.map((label) => {
      const result: GmailLabel = {
        id: label.id || '',
        name: label.name || '',
      };

      // Only include optional fields if they have values
      if (label.type) {
        result.type = label.type as 'system' | 'user';
      }

      if (label.messagesTotal !== undefined && label.messagesTotal !== null) {
        result.messageCount = label.messagesTotal;
      }

      return result;
    });

    return successResponse(results);
  } catch (error: unknown) {
    return handleGmailError(error);
  }
}

// Main entry point that creates the gmail client
export async function listLabels(
  args: unknown
): Promise<ToolResponse<GmailLabel[]>> {
  try {
    const auth = await getAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });
    return listLabelsWithClient(args, gmail);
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

  return errorResponse(
    `Gmail API error: ${err.message || 'Unknown error occurred'}`
  );
}

// Export for MCP server registration
export const listLabelsTool = {
  definition: listLabelsDefinition,
  handler: listLabels,
};
