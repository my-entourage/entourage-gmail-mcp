import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { GmailLabel } from '../../src/types.js';
import {
  listLabelsWithClient,
  GmailClientInterface,
} from '../../src/tools/list-labels.js';

// Create a mock gmail client factory
function createMockGmailClient() {
  const mockList = vi.fn();

  const client: GmailClientInterface = {
    users: {
      labels: {
        list: mockList,
      },
    },
  };

  return { client, mockList };
}

describe('gmail_list_labels', () => {
  let mockClient: GmailClientInterface;
  let mockList: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const mocks = createMockGmailClient();
    mockClient = mocks.client;
    mockList = mocks.mockList;
  });

  describe('successful label listing', () => {
    it('returns structured labels matching contract schema', async () => {
      mockList.mockResolvedValue({
        data: {
          labels: [
            {
              id: 'INBOX',
              name: 'INBOX',
              type: 'system',
              messagesTotal: 1250,
              messagesUnread: 42,
            },
            {
              id: 'SENT',
              name: 'SENT',
              type: 'system',
              messagesTotal: 500,
              messagesUnread: 0,
            },
            {
              id: 'Label_1',
              name: 'Work',
              type: 'user',
              messagesTotal: 200,
              messagesUnread: 5,
            },
          ],
        },
      });

      const result = await listLabelsWithClient({}, mockClient);

      expect(result.isError).toBeFalsy();

      const data: GmailLabel[] = JSON.parse(result.content[0].text);

      expect(data).toHaveLength(3);

      // Verify first label matches contract schema
      expect(data[0]).toEqual({
        id: 'INBOX',
        name: 'INBOX',
        type: 'system',
        messageCount: 1250,
      });

      // Verify user label
      expect(data[2]).toEqual({
        id: 'Label_1',
        name: 'Work',
        type: 'user',
        messageCount: 200,
      });
    });

    it('handles empty labels list', async () => {
      mockList.mockResolvedValue({ data: {} });

      const result = await listLabelsWithClient({}, mockClient);

      expect(result.isError).toBeFalsy();

      const data: GmailLabel[] = JSON.parse(result.content[0].text);
      expect(data).toEqual([]);
    });

    it('handles labels without message count', async () => {
      mockList.mockResolvedValue({
        data: {
          labels: [
            {
              id: 'Label_1',
              name: 'NoCount',
              type: 'user',
              // No messagesTotal
            },
          ],
        },
      });

      const result = await listLabelsWithClient({}, mockClient);
      const data: GmailLabel[] = JSON.parse(result.content[0].text);

      expect(data[0].messageCount).toBeUndefined();
    });

    it('handles labels without type', async () => {
      mockList.mockResolvedValue({
        data: {
          labels: [
            {
              id: 'Label_1',
              name: 'NoType',
              // No type
              messagesTotal: 100,
            },
          ],
        },
      });

      const result = await listLabelsWithClient({}, mockClient);
      const data: GmailLabel[] = JSON.parse(result.content[0].text);

      expect(data[0].type).toBeUndefined();
    });

    it('calls Gmail API with correct parameters', async () => {
      mockList.mockResolvedValue({ data: { labels: [] } });

      await listLabelsWithClient({}, mockClient);

      expect(mockList).toHaveBeenCalledWith({
        userId: 'me',
      });
    });

    it('returns both system and user labels', async () => {
      mockList.mockResolvedValue({
        data: {
          labels: [
            { id: 'INBOX', name: 'INBOX', type: 'system', messagesTotal: 100 },
            { id: 'SENT', name: 'SENT', type: 'system', messagesTotal: 50 },
            { id: 'DRAFT', name: 'DRAFT', type: 'system', messagesTotal: 5 },
            { id: 'IMPORTANT', name: 'IMPORTANT', type: 'system', messagesTotal: 200 },
            { id: 'Label_1', name: 'Work', type: 'user', messagesTotal: 150 },
            { id: 'Label_2', name: 'Personal', type: 'user', messagesTotal: 75 },
          ],
        },
      });

      const result = await listLabelsWithClient({}, mockClient);
      const data: GmailLabel[] = JSON.parse(result.content[0].text);

      const systemLabels = data.filter((l) => l.type === 'system');
      const userLabels = data.filter((l) => l.type === 'user');

      expect(systemLabels).toHaveLength(4);
      expect(userLabels).toHaveLength(2);
    });
  });

  describe('error handling', () => {
    it('returns helpful error on 401 authentication failure', async () => {
      const authError = new Error('Request had invalid authentication credentials');
      (authError as any).code = 401;
      mockList.mockRejectedValue(authError);

      const result = await listLabelsWithClient({}, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('authentication');
      expect(result.content[0].text).toContain('entourage-gmail-mcp auth');
    });

    it('returns helpful error on 403 forbidden', async () => {
      const forbiddenError = new Error('Insufficient Permission');
      (forbiddenError as any).code = 403;
      mockList.mockRejectedValue(forbiddenError);

      const result = await listLabelsWithClient({}, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('permission');
    });

    it('returns helpful error on 429 rate limit', async () => {
      const rateLimitError = new Error('Rate Limit Exceeded');
      (rateLimitError as any).code = 429;
      mockList.mockRejectedValue(rateLimitError);

      const result = await listLabelsWithClient({}, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('rate limit');
    });

    it('handles network errors gracefully', async () => {
      mockList.mockRejectedValue(new Error('Network error'));

      const result = await listLabelsWithClient({}, mockClient);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('error');
    });
  });
});

describe('gmail_list_labels permission errors', () => {
  it("passes on Google's reason, such as a disabled Gmail API", async () => {
    const reason = 'Gmail API has not been used in project 1 before or it is disabled.';
    const client = {
      users: {
        labels: {
          list: async () => {
            throw Object.assign(new Error(reason), { code: 403 });
          },
        },
      },
    };

    const result = await listLabelsWithClient({}, client);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(reason);
  });
});
