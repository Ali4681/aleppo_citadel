/**
 * Errors for people. Known API codes, backend messages and HTTP statuses become a translated sentence; the technical
 * text stays available as a small "details" line. Nothing here changes what is stored: sync keeps writing
 * `lastError` as before ('network' or the server's message) and the screens translate it when they show it.
 */
import { ApiError } from './api';
import type { MessageKey } from './i18n';

export type Friendly = { key: MessageKey; detail: string | null };

const BY_CODE: Record<string, MessageKey> = {
  ASSESSMENT_PENDING: 'errors.pending',
  ASSESSMENT_LOCKED: 'errors.locked',
  PHOTO_LIMIT: 'errors.photoLimit',
  PHOTO_INVALID: 'errors.photoInvalid',
  PHOTO_MISSING: 'errors.photoInvalid',
  FIELD_FORBIDDEN: 'errors.forbidden',
  CLIENT_ID_TAKEN: 'errors.conflict',
  PHOTO_ID_TAKEN: 'errors.conflict',
  RECORD_GONE: 'errors.notFound',
  TIMEOUT: 'errors.timeout',
  NOT_A_BUILDING: 'errors.notBuilding',
};

/** The backend's English messages (sync stores the message, not the code). */
const BY_MESSAGE: [RegExp, MessageKey][] = [
  [/already has an assessment waiting for review/i, 'errors.pending'],
  [/only drafts|can only be changed on drafts|not waiting for review/i, 'errors.locked'],
  [/at most \d+ photos/i, 'errors.photoLimit'],
  [/must be a jpeg|attach one image/i, 'errors.photoInvalid'],
  [/not found/i, 'errors.notFound'],
  [/cannot change these fields/i, 'errors.forbidden'],
  [/id is already used/i, 'errors.conflict'],
  [/^HTTP 401\b|unauthorized/i, 'errors.unauthorized'],
  [/^HTTP 403\b|forbidden/i, 'errors.forbidden'],
  [/^HTTP 404\b/i, 'errors.notFound'],
  [/^HTTP 409\b/i, 'errors.conflict'],
  [/^HTTP 413\b|too large/i, 'errors.tooLarge'],
  [/^HTTP 429\b|too many/i, 'errors.rateLimited'],
  [/^HTTP 5\d\d\b/i, 'errors.server'],
  [/^HTTP 4\d\d\b/i, 'errors.refused'],
  [/timeout|no answer within/i, 'errors.timeout'],
  [/network|fetch failed|request failed/i, 'errors.network'],
];

function byStatus(status: number): MessageKey {
  if (status === 401) return 'errors.unauthorized';
  if (status === 403) return 'errors.forbidden';
  if (status === 404) return 'errors.notFound';
  if (status === 409) return 'errors.conflict';
  if (status === 413) return 'errors.tooLarge';
  if (status === 429) return 'errors.rateLimited';
  if (status >= 500) return 'errors.server';
  if (status >= 400) return 'errors.refused';
  return 'errors.generic';
}

export function friendlyError(error: unknown): Friendly {
  if (error instanceof ApiError) {
    const detail = error.describe();
    if (error.kind === 'network') return { key: 'errors.network', detail };
    if (error.kind === 'timeout') return { key: 'errors.timeout', detail };
    if (error.kind === 'request') return { key: 'errors.request', detail };
    if (error.code && BY_CODE[error.code]) return { key: BY_CODE[error.code], detail };
    return { key: byStatus(error.status), detail };
  }
  const text = error instanceof Error ? error.message : String(error ?? '');
  return friendlyText(text);
}

/** A stored error string ('network', a server message, "HTTP 500 · …"). */
export function friendlyText(raw: string | null | undefined): Friendly {
  const text = (raw ?? '').trim();
  if (!text) return { key: 'errors.generic', detail: null };
  if (text === 'network') return { key: 'errors.network', detail: null };
  // Sync stores some refusals as their code (e.g. NOT_A_BUILDING: a photo the building gate refused).
  if (BY_CODE[text]) return { key: BY_CODE[text], detail: null };
  const match = BY_MESSAGE.find(([pattern]) => pattern.test(text));
  return { key: match ? match[1] : 'errors.generic', detail: text };
}
