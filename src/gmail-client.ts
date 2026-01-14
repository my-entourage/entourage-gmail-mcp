import { google, gmail_v1 } from 'googleapis';
import { getAuthClient } from './oauth.js';

let gmailClient: gmail_v1.Gmail | null = null;

export async function getGmailClient(): Promise<gmail_v1.Gmail> {
  if (!gmailClient) {
    const auth = await getAuthClient();
    gmailClient = google.gmail({ version: 'v1', auth });
  }
  return gmailClient;
}

// Helper to extract header value from Gmail message
export function getHeader(
  message: gmail_v1.Schema$Message,
  headerName: string
): string {
  const headers = message.payload?.headers || [];
  const header = headers.find(
    (h) => h.name?.toLowerCase() === headerName.toLowerCase()
  );
  return header?.value || '';
}

// Helper to parse From header
export function parseFrom(message: gmail_v1.Schema$Message): string {
  return getHeader(message, 'From');
}

// Helper to parse To header into array
export function parseTo(message: gmail_v1.Schema$Message): string[] {
  const to = getHeader(message, 'To');
  if (!to) return [];
  return to.split(',').map((addr) => addr.trim());
}

// Helper to parse Cc header into array
export function parseCc(message: gmail_v1.Schema$Message): string[] {
  const cc = getHeader(message, 'Cc');
  if (!cc) return [];
  return cc.split(',').map((addr) => addr.trim());
}

// Helper to convert Gmail internalDate to ISO 8601
export function internalDateToISO(internalDate: string | null | undefined): string {
  if (!internalDate) return new Date().toISOString();
  const timestamp = parseInt(internalDate, 10);
  return new Date(timestamp).toISOString();
}

// Helper to extract body text from message parts
export function extractBody(message: gmail_v1.Schema$Message): {
  text: string;
  html?: string;
} {
  const payload = message.payload;
  if (!payload) return { text: '' };

  // Simple message with body directly on payload
  if (payload.body?.data) {
    const decoded = decodeBase64Url(payload.body.data);
    const mimeType = payload.mimeType || '';
    if (mimeType.includes('html')) {
      return { text: '', html: decoded };
    }
    return { text: decoded };
  }

  // Multipart message
  let textBody = '';
  let htmlBody: string | undefined;

  function processParts(parts: gmail_v1.Schema$MessagePart[] | undefined) {
    if (!parts) return;

    for (const part of parts) {
      const mimeType = part.mimeType || '';

      if (part.body?.data) {
        const decoded = decodeBase64Url(part.body.data);
        if (mimeType === 'text/plain' && !textBody) {
          textBody = decoded;
        } else if (mimeType === 'text/html' && !htmlBody) {
          htmlBody = decoded;
        }
      }

      // Recurse into nested parts
      if (part.parts) {
        processParts(part.parts);
      }
    }
  }

  processParts(payload.parts);

  return { text: textBody, html: htmlBody };
}

// Helper to extract attachments info
export function extractAttachments(
  message: gmail_v1.Schema$Message
): Array<{ filename: string; mimeType: string; size: number }> {
  const attachments: Array<{ filename: string; mimeType: string; size: number }> = [];

  function processParts(parts: gmail_v1.Schema$MessagePart[] | undefined) {
    if (!parts) return;

    for (const part of parts) {
      // An attachment has a filename and an attachmentId
      if (part.filename && part.body?.attachmentId) {
        attachments.push({
          filename: part.filename,
          mimeType: part.mimeType || 'application/octet-stream',
          size: part.body.size || 0,
        });
      }

      // Recurse into nested parts
      if (part.parts) {
        processParts(part.parts);
      }
    }
  }

  processParts(message.payload?.parts);

  return attachments;
}

// Decode base64url encoded string
function decodeBase64Url(data: string): string {
  // Replace URL-safe characters with standard base64
  const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
  // Decode using Buffer in Node.js
  return Buffer.from(base64, 'base64').toString('utf-8');
}
