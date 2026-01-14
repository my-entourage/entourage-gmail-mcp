import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SearchEmailResult } from '../../src/types.js';
import {
  searchEmailsWithClient,
  GmailClientInterface,
} from '../../src/tools/search-emails.js';

// Create a mock gmail client factory
function createMockGmailClient() {
  const mockList = vi.fn();
  const mockGet = vi.fn();

  const client: GmailClientInterface = {
    users: {
      messages: {
        list: mockList,
        get: mockGet,
      },
    },
  };

  return { client, mockList, mockGet };
}

describe('gmail_search_emails', () => {
  let mockClient: GmailClientInterface;
  let mockList: ReturnType<typeof vi.fn>;
  let mockGet: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const mocks = createMockGmailClient();
    mockClient = mocks.client;
    mockList = mocks.mockList;
    mockGet = mocks.mockGet;
  });

  describe('input validation', () => {
    it('requires a query parameter', async () => {
      const result = await searchEmailsWithClient({ query: '' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Query is required');
    });

    it('accepts valid query and maxResults', async () => {
      mockList.mockResolvedValue({ data: { messages: [] } });

      const result = await searchEmailsWithClient(
        { query: 'test', maxResults: 10 },
        mockClient
      );

      expect(result.isError).toBeFalsy();
    });

    it('rejects maxResults over 100', async () => {
      const result = await searchEmailsWithClient(
        { query: 'test', maxResults: 101 },
        mockClient
      );

      expect(result.isError).toBe(true);
    });

    it('rejects maxResults under 1', async () => {
      const result = await searchEmailsWithClient(
        { query: 'test', maxResults: 0 },
        mockClient
      );

      expect(result.isError).toBe(true);
    });
  });

  describe('successful searches', () => {
    it('returns structured results matching contract schema', async () => {
      mockList.mockResolvedValue({
        data: {
          messages: [
            { id: 'msg1', threadId: 'thread1' },
            { id: 'msg2', threadId: 'thread2' },
          ],
        },
      });

      mockGet
        .mockResolvedValueOnce({
          data: {
            id: 'msg1',
            threadId: 'thread1',
            snippet: 'Preview text for email 1',
            labelIds: ['INBOX', 'IMPORTANT'],
            internalDate: '1704067200000',
            payload: {
              headers: [
                { name: 'From', value: 'Alice <alice@example.com>' },
                { name: 'Subject', value: 'Test Subject 1' },
                { name: 'Date', value: 'Mon, 01 Jan 2024 00:00:00 -0800' },
              ],
            },
          },
        })
        .mockResolvedValueOnce({
          data: {
            id: 'msg2',
            threadId: 'thread2',
            snippet: 'Preview text for email 2',
            labelIds: ['INBOX'],
            internalDate: '1704153600000',
            payload: {
              headers: [
                { name: 'From', value: 'Bob <bob@example.com>' },
                { name: 'Subject', value: 'Test Subject 2' },
                { name: 'Date', value: 'Tue, 02 Jan 2024 00:00:00 -0800' },
              ],
            },
          },
        });

      const result = await searchEmailsWithClient(
        { query: 'test', maxResults: 10 },
        mockClient
      );

      expect(result.isError).toBeFalsy();

      const data: SearchEmailResult[] = JSON.parse(result.content[0].text);

      expect(data).toHaveLength(2);

      // Verify first result matches contract schema
      expect(data[0]).toEqual({
        id: 'msg1',
        threadId: 'thread1',
        from: 'Alice <alice@example.com>',
        subject: 'Test Subject 1',
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), // ISO 8601 format
        snippet: 'Preview text for email 1',
        labels: ['INBOX', 'IMPORTANT'],
      });

      // Verify second result
      expect(data[1]).toMatchObject({
        id: 'msg2',
        threadId: 'thread2',
        from: 'Bob <bob@example.com>',
        subject: 'Test Subject 2',
      });
    });

    it('handles empty search results', async () => {
      mockList.mockResolvedValue({ data: {} });

      const result = await searchEmailsWithClient(
        { query: 'nonexistent query' },
        mockClient
      );

      expect(result.isError).toBeFalsy();

      const data: SearchEmailResult[] = JSON.parse(result.content[0].text);
      expect(data).toEqual([]);
    });

    it('uses default maxResults of 20', async () => {
      mockList.mockResolvedValue({ data: { messages: [] } });

      await searchEmailsWithClient({ query: 'test' }, mockClient);

      expect(mockList).toHaveBeenCalledWith(
        expect.objectContaining({
          maxResults: 20,
        })
      );
    });

    it('passes custom maxResults to API', async () => {
      mockList.mockResolvedValue({ data: { messages: [] } });

      await searchEmailsWithClient({ query: 'test', maxResults: 50 }, mockClient);

      expect(mockList).toHaveBeenCalledWith(
        expect.objectContaining({
          maxResults: 50,
        })
      );
    });

    it('passes query to Gmail API correctly', async () => {
      mockList.mockResolvedValue({ data: { messages: [] } });

      await searchEmailsWithClient(
        { query: 'from:alice@example.com subject:test' },
        mockClient
      );

      expect(mockList).toHaveBeenCalledWith(
        expect.objectContaining({
          q: 'from:alice@example.com subject:test',
          userId: 'me',
        })
      );
    });
  });

  describe('error handling', () => {
    it('returns helpful error on 401 authentication failure', async () => {
      const authError = new Error('Request had invalid authentication credentials');
      (authError as any).code = 401;
      mockList.mockRejectedValue(authError);

      const result = await searchEmailsWithClient({ query: 'test' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('authentication');
      expect(result.content[0].text).toContain('entourage-gmail-mcp auth');
    });

    it('returns helpful error on 403 forbidden', async () => {
      const forbiddenError = new Error('Insufficient Permission');
      (forbiddenError as any).code = 403;
      mockList.mockRejectedValue(forbiddenError);

      const result = await searchEmailsWithClient({ query: 'test' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('permission');
    });

    it('returns helpful error on 429 rate limit', async () => {
      const rateLimitError = new Error('Rate Limit Exceeded');
      (rateLimitError as any).code = 429;
      mockList.mockRejectedValue(rateLimitError);

      const result = await searchEmailsWithClient({ query: 'test' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('rate limit');
    });

    it('returns helpful error for invalid query syntax', async () => {
      const queryError = new Error('Invalid query');
      (queryError as any).code = 400;
      mockList.mockRejectedValue(queryError);

      const result = await searchEmailsWithClient(
        { query: 'invalid:::query' },
        mockClient
      );

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Invalid');
    });

    it('handles network errors gracefully', async () => {
      mockList.mockRejectedValue(new Error('Network error'));

      const result = await searchEmailsWithClient({ query: 'test' }, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('error');
    });
  });

  describe('output format', () => {
    it('returns date in ISO 8601 format', async () => {
      mockList.mockResolvedValue({
        data: { messages: [{ id: 'msg1', threadId: 'thread1' }] },
      });

      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          snippet: 'Test',
          labelIds: [],
          internalDate: '1704067200000', // Unix timestamp in ms
          payload: {
            headers: [
              { name: 'From', value: 'test@example.com' },
              { name: 'Subject', value: 'Test' },
              { name: 'Date', value: 'Mon, 01 Jan 2024 08:00:00 +0000' },
            ],
          },
        },
      });

      const result = await searchEmailsWithClient({ query: 'test' }, mockClient);
      const data: SearchEmailResult[] = JSON.parse(result.content[0].text);

      // Should be ISO 8601 format
      expect(data[0].date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    });

    it('handles missing labels gracefully', async () => {
      mockList.mockResolvedValue({
        data: { messages: [{ id: 'msg1', threadId: 'thread1' }] },
      });

      mockGet.mockResolvedValue({
        data: {
          id: 'msg1',
          threadId: 'thread1',
          snippet: 'Test',
          // labelIds is undefined
          internalDate: '1704067200000',
          payload: {
            headers: [
              { name: 'From', value: 'test@example.com' },
              { name: 'Subject', value: 'Test' },
              { name: 'Date', value: 'Mon, 01 Jan 2024 08:00:00 +0000' },
            ],
          },
        },
      });

      const result = await searchEmailsWithClient({ query: 'test' }, mockClient);
      const data: SearchEmailResult[] = JSON.parse(result.content[0].text);

      // Labels should be optional, so result should still be valid
      expect(data[0].id).toBe('msg1');
      expect(data[0].labels).toBeUndefined();
    });
  });
});
