import { google, gmail_v1 } from 'googleapis';
import { getAuthClient } from '../oauth.js';
import {
  ReadEmailInputSchema,
  EmailContent,
  ToolResponse,
  successResponse,
  errorResponse,
} from '../types.js';
import {
  getHeader,
  parseTo,
  parseCc,
  internalDateToISO,
  extractBody,
  extractAttachments,
} from '../gmail-client.js';

export const readEmailDefinition = {
  name: 'gmail_read_email',
  description:
    'Get the full content of an email by its message ID. Returns the email body, headers, and attachment metadata.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      messageId: {
        type: 'string',
        description: 'The Gmail message ID (from search results)',
      },
    },
    required: ['messageId'],
  },
};

// For dependency injection in tests
export interface GmailClientInterface {
  users: {
    messages: {
      get: (params: gmail_v1.Params$Resource$Users$Messages$Get) => Promise<{ data: gmail_v1.Schema$Message }>;
    };
  };
}

// Internal implementation that accepts a gmail client
export async function readEmailWithClient(
  args: unknown,
  gmailClient: GmailClientInterface
): Promise<ToolResponse<EmailContent>> {
  // Validate input
  const parseResult = ReadEmailInputSchema.safeParse(args);
  if (!parseResult.success) {
    const errorMessage = parseResult.error.errors
      .map((e) => e.message)
      .join(', ');
    return errorResponse(`Invalid input: ${errorMessage}`);
  }

  const { messageId } = parseResult.data;

  try {
    const messageResponse = await gmailClient.users.messages.get({
      userId: 'me',
      id: messageId,
      format: 'full',
    });

    const message = messageResponse.data;

    // Extract body content
    const body = extractBody(message);

    // Extract attachments
    const attachments = extractAttachments(message);

    // Parse CC recipients
    const cc = parseCc(message);

    const result: EmailContent = {
      id: message.id || '',
      threadId: message.threadId || '',
      from: getHeader(message, 'From'),
      to: parseTo(message),
      subject: getHeader(message, 'Subject'),
      date: internalDateToISO(message.internalDate),
      body: body,
    };

    // Only include optional fields if they have values
    if (cc.length > 0) {
      result.cc = cc;
    }

    if (attachments.length > 0) {
      result.attachments = attachments;
    }

    return successResponse(result);
  } catch (error: unknown) {
    return handleGmailError(error);
  }
}

// Main entry point that creates the gmail client
export async function readEmail(
  args: unknown
): Promise<ToolResponse<EmailContent>> {
  try {
    const auth = await getAuthClient();
    const gmail = google.gmail({ version: 'v1', auth });
    return readEmailWithClient(args, gmail);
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

  if (err.code === 404) {
    return errorResponse(
      'Email not found. The message may have been deleted or the ID is invalid.'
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
export const readEmailTool = {
  definition: readEmailDefinition,
  handler: readEmail,
};
