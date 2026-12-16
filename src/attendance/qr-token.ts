import { createHmac, timingSafeEqual } from 'crypto';
import { requireEnv } from '../common/env';

// The QR code rotates every 30 seconds. A token from the previous window is
// still accepted so a scan right at the boundary does not fail.
const WINDOW_MS = 30_000;

function signature(eventId: string, window: number): string {
  return createHmac('sha256', requireEnv('QR_SECRET'))
    .update(`${eventId}:${window}`)
    .digest('base64url')
    .slice(0, 32);
}

export function issueQrToken(eventId: string, now: number): { token: string; expiresAt: Date } {
  const window = Math.floor(now / WINDOW_MS);
  return {
    token: `${eventId}.${window}.${signature(eventId, window)}`,
    expiresAt: new Date((window + 1) * WINDOW_MS),
  };
}

// Returns the event id if the token is authentic and current, otherwise null.
export function parseQrToken(token: string, now: number): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [eventId, windowText, sig] = parts;
  const window = Number(windowText);
  if (!eventId || !Number.isInteger(window)) {
    return null;
  }

  const current = Math.floor(now / WINDOW_MS);
  if (window !== current && window !== current - 1) {
    return null;
  }

  const expected = signature(eventId, window);
  const given = Buffer.from(sig);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return null;
  }
  return eventId;
}
