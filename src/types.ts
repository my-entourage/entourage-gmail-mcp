import { z } from 'zod';

// Input schemas for tool validation
export const SearchEmailsInputSchema = z.object({
  query: z.string().min(1, 'Query is required'),
  maxResults: z.number().min(1).max(100).optional().default(20),
});

export const ReadEmailInputSchema = z.object({
  messageId: z.string().min(1, 'Message ID is required'),
});

export const ListLabelsInputSchema = z.object({});

// Output types matching the contract schemas

export interface SearchEmailResult {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  labels?: string[];
}

export interface EmailContent {
  id: string;
  threadId: string;
  from: string;
  to: string[];
  cc?: string[];
  subject: string;
  date: string;
  body: {
    text: string;
    html?: string;
  };
  attachments?: Array<{
    filename: string;
    mimeType: string;
    size: number;
  }>;
}

export interface GmailLabel {
  id: string;
  name: string;
  type?: 'system' | 'user';
  messageCount?: number;
}

// MCP Tool response format
export interface ToolResponse<T> {
  content: Array<{
    type: 'text';
    text: string;
  }>;
  isError?: boolean;
}

// Helper to create success response
export function successResponse<T>(data: T): ToolResponse<T> {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

// Helper to create error response
export function errorResponse(message: string): ToolResponse<never> {
  return {
    content: [
      {
        type: 'text',
        text: message,
      },
    ],
    isError: true,
  };
}

// Type exports for input types
export type SearchEmailsInput = z.infer<typeof SearchEmailsInputSchema>;
export type ReadEmailInput = z.infer<typeof ReadEmailInputSchema>;
export type ListLabelsInput = z.infer<typeof ListLabelsInputSchema>;
