import type { TFunction } from 'i18next';
import { cooldownReasonKey } from './cooldowns';

export type FormattedAuthFileStatusMessage = {
  label: string | null;
  detail: string | null;
  raw: string;
};

const COOLDOWN_REASON_CODES = new Set([
  'quota',
  'credential_quota',
  'cloudflare_challenge',
  'invalid_grant',
  'unauthorized',
  'payment_required',
  'not_found',
  'model_not_supported',
  'transient_error',
]);

const STATUS_REASON_KEYS: Record<string, string> = {
  rate_limit_error: 'auth_files.status_reason_rate_limit',
  rate_limit_exceeded: 'auth_files.status_reason_rate_limit',
  rate_limited: 'auth_files.status_reason_rate_limit',
  resource_exhausted: 'auth_files.status_reason_rate_limit',
  too_many_requests: 'auth_files.status_reason_rate_limit',
  usage_limit_reached: 'auth_files.status_reason_usage_limit',
  usage_not_included: 'auth_files.status_reason_usage_limit',
  credits_required: 'auth_files.status_reason_credits_required',
  out_of_credits: 'auth_files.status_reason_credits_required',
  overloaded_error: 'auth_files.status_reason_overloaded',
  server_is_overloaded: 'auth_files.status_reason_overloaded',
  service_unavailable: 'auth_files.status_reason_overloaded',
  unavailable: 'auth_files.status_reason_overloaded',
  authentication_error: 'auth_files.status_reason_auth_error',
  invalid_api_key: 'auth_files.status_reason_auth_error',
  unauthenticated: 'auth_files.status_reason_auth_error',
  permission_error: 'auth_files.status_reason_permission_denied',
  permission_denied: 'auth_files.status_reason_permission_denied',
  forbidden: 'auth_files.status_reason_permission_denied',
  token_expired: 'auth_files.status_reason_token_expired',
  expired_token: 'auth_files.status_reason_token_expired',
  invalid_token: 'auth_files.status_reason_token_expired',
  insufficient_quota: 'auth_files.status_reason_billing_error',
  billing_error: 'auth_files.status_reason_billing_error',
  api_error: 'auth_files.status_reason_upstream_error',
  upstream_error: 'auth_files.status_reason_upstream_error',
  internal_error: 'auth_files.status_reason_upstream_error',
  server_error: 'auth_files.status_reason_upstream_error',
  invalid_request_error: 'auth_files.status_reason_invalid_request',
  bad_request: 'auth_files.status_reason_invalid_request',
};

const SNAKE_OR_KEBAB_TOKEN = /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)+$/;
const GENERIC_ERROR_TOKENS = new Set(['error', 'err', 'unknown', 'failed']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const readTrimmedString = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const normalizeToken = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

const humanizeToken = (token: string): string => {
  const words = token
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!words) return '';
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
};

const resolveReasonLabel = (code: string, t: TFunction): string | null => {
  const normalized = normalizeToken(code);
  if (!normalized || GENERIC_ERROR_TOKENS.has(normalized)) return null;

  if (COOLDOWN_REASON_CODES.has(normalized)) {
    return t(cooldownReasonKey(normalized));
  }

  if (Object.prototype.hasOwnProperty.call(STATUS_REASON_KEYS, normalized)) {
    return t(STATUS_REASON_KEYS[normalized]);
  }

  if (SNAKE_OR_KEBAB_TOKEN.test(code.trim().toLowerCase())) {
    return humanizeToken(code);
  }

  return null;
};

const tryParseEmbeddedJson = (raw: string): Record<string, unknown> | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed: unknown = JSON.parse(trimmed.slice(start, end + 1));
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  return null;
};

type ExtractedErrorFields = {
  codes: string[];
  message: string | null;
};

const extractErrorFields = (payload: Record<string, unknown>): ExtractedErrorFields => {
  const codes: string[] = [];
  const pushCode = (candidate: unknown) => {
    const str = readTrimmedString(candidate);
    if (!str) return;
    if (GENERIC_ERROR_TOKENS.has(normalizeToken(str))) return;
    if (!codes.includes(str)) codes.push(str);
  };

  const nestedError = isRecord(payload.error) ? payload.error : null;
  const nestedDetails =
    nestedError && isRecord(nestedError.details)
      ? nestedError.details
      : isRecord(payload.details)
        ? payload.details
        : null;
  const nestedDetailObj = isRecord(payload.detail) ? payload.detail : null;

  // Prefer the most specific error code first (e.g. details.error_code = credits_required)
  pushCode(nestedDetails?.error_code);
  pushCode(nestedDetails?.code);
  pushCode(nestedDetails?.reason);
  pushCode(nestedError?.code);
  pushCode(nestedError?.type);
  pushCode(nestedError?.status);
  pushCode(nestedDetailObj?.code);
  pushCode(nestedDetailObj?.type);
  pushCode(payload.error_code);
  pushCode(payload.code);
  pushCode(payload.reason);
  pushCode(payload.type);
  pushCode(payload.status);

  const message =
    readTrimmedString(nestedError?.message) ??
    readTrimmedString(nestedDetailObj?.message) ??
    readTrimmedString(payload.message) ??
    readTrimmedString(payload.error_description) ??
    readTrimmedString(payload.detail) ??
    (typeof payload.error === 'string' ? readTrimmedString(payload.error) : null);

  return { codes, message };
};

/**
 * Formats an auth file's raw `status_message` into a human-friendly label and optional
 * detail message so cards never dump raw JSON blobs or internal snake_case reason codes.
 */
export function formatAuthFileStatusMessage(
  rawMessage: string,
  t: TFunction
): FormattedAuthFileStatusMessage {
  const raw = rawMessage.trim();
  if (!raw) {
    return { label: null, detail: null, raw: '' };
  }

  // 1. Direct known reason token or snake_case identifier (e.g. `credential_quota`)
  const directLabel = resolveReasonLabel(raw, t);
  if (directLabel) {
    return { label: directLabel, detail: null, raw };
  }

  // 2. Structured JSON upstream error (bare JSON or prefixed e.g. `HTTP 429: {...}`)
  const parsed = tryParseEmbeddedJson(raw);
  if (parsed) {
    const { codes, message } = extractErrorFields(parsed);
    let label: string | null = null;
    for (const code of codes) {
      label = resolveReasonLabel(code, t);
      if (label) break;
    }

    const detail = message && (!label || message.toLowerCase() !== label.toLowerCase()) ? message : null;
    if (label || detail) {
      return { label, detail, raw };
    }
  }

  // 3. Plain human-readable text: show directly without adding a synthetic label
  return { label: null, detail: raw, raw };
}

export function formatAuthFileStatusTooltip(
  formatted: FormattedAuthFileStatusMessage
): string {
  if (formatted.label && formatted.detail) {
    return `${formatted.label}: ${formatted.detail}`;
  }
  return formatted.label ?? formatted.detail ?? formatted.raw;
}
