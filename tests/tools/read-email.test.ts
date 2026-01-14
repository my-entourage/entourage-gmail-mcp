import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { EmailContent } from '../../src/types.js';
import {
  readEmailWithClient,
  GmailClientInterface,
} from '../../src/tools/read-email.js';

// Create a mock gmail client factory
function createMockGmailClient() {
  const mockGet = vi.fn();

  const client: GmailClientInterface = {
    users: {
      messages: {
        get: mockGet,
      },
    },
  };

  return { client, mockGet };
}

describe('gmail_read_email', () => {
  let mockClient: GmailClientInterface;
  let mockGet: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const mocks = createMockGmailClient();
    mockClient = mocks.client;
    mockGet = mocks.mockGet;
  });

  describe('input validation', () => {
    it('requires a messageId parameter', async () => {
      const result = await readEmailWithClient({ messageId: '' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Message ID is required');
    });

    it('accepts valid messageId', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'From', value: 'alice@example.com' },
              { name: 'To', value: 'bob@example.com' },
              { name: 'Subject', value: 'Test' },
              { name: 'Date', value: 'Mon, 01 Jan 2024 00:00:00 -0800' },
            ],
            body: {
              data: 'VGVzdCBib2R5IGNvbnRlbnQ=', // "Test body content" in base64
            },
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);

      expect(result.isError).toBeFalsy();
    });
  });

  describe('successful reads', () => {
    it('returns structured email content matching contract schema', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'multipart/alternative',
            headers: [
              { name: 'From', value: 'Alice Smith <alice@example.com>' },
              { name: 'To', value: 'bob@example.com, charlie@example.com' },
              { name: 'Cc', value: 'dave@example.com' },
              { name: 'Subject', value: 'Test Email Subject' },
              { name: 'Date', value: 'Mon, 01 Jan 2024 00:00:00 -0800' },
            ],
            body: { size: 0 },
            parts: [
              {
                mimeType: 'text/plain',
                body: {
                  data: 'VGhpcyBpcyB0aGUgcGxhaW4gdGV4dCBib2R5Lg==', // "This is the plain text body."
                },
              },
              {
                mimeType: 'text/html',
                body: {
                  data: 'PHA-VGhpcyBpcyB0aGUgSFRNTCBib2R5LjwvcD4=', // "<p>This is the HTML body.</p>"
                },
              },
            ],
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);

      expect(result.isError).toBeFalsy();

      const data: EmailContent = JSON.parse(result.content[0].text);

      // Verify all required fields
      expect(data.id).toBe('msg1');
      expect(data.threadId).toBe('thread1');
      expect(data.from).toBe('Alice Smith <alice@example.com>');
      expect(data.to).toEqual(['bob@example.com', 'charlie@example.com']);
      expect(data.cc).toEqual(['dave@example.com']);
      expect(data.subject).toBe('Test Email Subject');
      expect(data.date).toMatch(/^\d{4}-\d{2}-\d{2}T/); // ISO 8601 format
      expect(data.body.text).toBe('This is the plain text body.');
      expect(data.body.html).toBe('<p>This is the HTML body.</p>');
    });

    it('handles email with attachments', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'multipart/mixed',
            headers: [
              { name: 'From', value: 'bob@example.com' },
              { name: 'To', value: 'alice@example.com' },
              { name: 'Subject', value: 'Document Attached' },
            ],
            body: { size: 0 },
            parts: [
              {
                mimeType: 'text/plain',
                body: {
                  data: 'SGVyZSBpcyB0aGUgZG9jdW1lbnQu', // "Here is the document."
                },
              },
              {
                mimeType: 'application/pdf',
                filename: 'document.pdf',
                body: {
                  attachmentId: 'attachment-id-123',
                  size: 102400,
                },
              },
              {
                mimeType: 'image/png',
                filename: 'screenshot.png',
                body: {
                  attachmentId: 'attachment-id-456',
                  size: 51200,
                },
              },
            ],
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);
      const data: EmailContent = JSON.parse(result.content[0].text);

      expect(data.attachments).toHaveLength(2);
      expect(data.attachments![0]).toEqual({
        filename: 'document.pdf',
        mimeType: 'application/pdf',
        size: 102400,
      });
      expect(data.attachments![1]).toEqual({
        filename: 'screenshot.png',
        mimeType: 'image/png',
        size: 51200,
      });
    });

    it('handles email without CC', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'From', value: 'alice@example.com' },
              { name: 'To', value: 'bob@example.com' },
              { name: 'Subject', value: 'No CC' },
            ],
            body: {
              data: 'VGVzdA==', // "Test"
            },
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);
      const data: EmailContent = JSON.parse(result.content[0].text);

      expect(data.cc).toBeUndefined();
    });

    it('handles email without attachments', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'From', value: 'alice@example.com' },
              { name: 'To', value: 'bob@example.com' },
              { name: 'Subject', value: 'No Attachments' },
            ],
            body: {
              data: 'VGVzdA==', // "Test"
            },
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);
      const data: EmailContent = JSON.parse(result.content[0].text);

      expect(data.attachments).toBeUndefined();
    });

    it('handles plain text only email', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'From', value: 'alice@example.com' },
              { name: 'To', value: 'bob@example.com' },
              { name: 'Subject', value: 'Plain Text' },
            ],
            body: {
              data: 'VGhpcyBpcyBwbGFpbiB0ZXh0Lg==', // "This is plain text."
            },
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);
      const data: EmailContent = JSON.parse(result.content[0].text);

      expect(data.body.text).toBe('This is plain text.');
      expect(data.body.html).toBeUndefined();
    });

    it('calls Gmail API with correct parameters', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'test-msg-id',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'From', value: 'test@example.com' },
              { name: 'To', value: 'recipient@example.com' },
              { name: 'Subject', value: 'Test' },
            ],
            body: { data: 'VGVzdA==' },
          },
        },
      });

      await readEmailWithClient({ messageId: 'test-msg-id' }, mockClient);

      expect(mockGet).toHaveBeenCalledWith({
        userId: 'me',
        id: 'test-msg-id',
        format: 'full',
      });
    });
  });

  describe('error handling', () => {
    it('returns helpful error on 401 authentication failure', async () => {
      const authError = new Error('Request had invalid authentication credentials');
      (authError as any).code = 401;
      mockGet.mockRejectedValue(authError);

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('authentication');
      expect(result.content[0].text).toContain('entourage-gmail-mcp auth');
    });

    it('returns helpful error on 404 not found', async () => {
      const notFoundError = new Error('Message not found');
      (notFoundError as any).code = 404;
      mockGet.mockRejectedValue(notFoundError);

      const result = await readEmailWithClient({ messageId: 'nonexistent' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('not found');
    });

    it('returns helpful error on 403 forbidden', async () => {
      const forbiddenError = new Error('Insufficient Permission');
      (forbiddenError as any).code = 403;
      mockGet.mockRejectedValue(forbiddenError);

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('permission');
    });

    it('handles network errors gracefully', async () => {
      mockGet.mockRejectedValue(new Error('Network error'));

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('error');
    });
  });

  describe('output format', () => {
    it('returns date in ISO 8601 format', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'From', value: 'test@example.com' },
              { name: 'To', value: 'recipient@example.com' },
              { name: 'Subject', value: 'Test' },
            ],
            body: { data: 'VGVzdA==' },
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);
      const data: EmailContent = JSON.parse(result.content[0].text);

      expect(data.date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    });

    it('parses multiple To recipients correctly', async () => {
      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          internalDate: '1704067200000',
          payload: {
            mimeType: 'text/plain',
            headers: [
              { name: 'From', value: 'sender@example.com' },
              { name: 'To', value: 'alice@example.com, bob@example.com, charlie@example.com' },
              { name: 'Subject', value: 'Multiple Recipients' },
            ],
            body: { data: 'VGVzdA==' },
          },
        },
      });

      const result = await readEmailWithClient({ messageId: 'msg1' }, mockClient);
      const data: EmailContent = JSON.parse(result.content[0].text);

      expect(data.to).toEqual([
        'alice@example.com',
        'bob@example.com',
        'charlie@example.com',
      ]);
    });
  });
});
