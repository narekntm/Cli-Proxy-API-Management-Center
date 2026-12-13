import { describe, expect, test } from 'bun:test';
import i18n from '../src/i18n/index';
import {
  formatAuthFileStatusMessage,
  formatAuthFileStatusTooltip,
} from '../src/features/authFiles/statusMessage';

describe('formatAuthFileStatusMessage', () => {
  test('formats Anthropic rate_limit_error JSON into clean label and readable message', () => {
    const raw = JSON.stringify({
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: "This request would exceed your account's rate limit. Please try again later.",
      },
      request_id: 'req_test_001',
    });

    const formatted = formatAuthFileStatusMessage(raw, i18n.t.bind(i18n));
    expect(formatted.label).toBe(i18n.t('auth_files.status_reason_rate_limit'));
    expect(formatted.detail).toBe(
      "This request would exceed your account's rate limit. Please try again later."
    );
    expect(formatted.raw).toBe(raw);
    expect(formatAuthFileStatusTooltip(formatted)).toBe(
      `${i18n.t('auth_files.status_reason_rate_limit')}: This request would exceed your account's rate limit. Please try again later.`
    );
  });

  test('prefers specific nested error_code like credits_required over generic wrapper type', () => {
    const raw = JSON.stringify({
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: 'Usage credits are required for this model.',
        details: {
          error_code: 'credits_required',
          disabled_reason: 'out_of_credits',
        },
      },
    });

    const formatted = formatAuthFileStatusMessage(raw, i18n.t.bind(i18n));
    expect(formatted.label).toBe(i18n.t('auth_files.status_reason_credits_required'));
    expect(formatted.detail).toBe('Usage credits are required for this model.');
  });

  test('maps internal CLIProxyAPI snake_case reason codes to localized cooldown labels', () => {
    const formatted = formatAuthFileStatusMessage('credential_quota', i18n.t.bind(i18n));
    expect(formatted.label).toBe(i18n.t('auth_files.cooldown_reason_credential_quota'));
    expect(formatted.detail).toBeNull();
    expect(formatAuthFileStatusTooltip(formatted)).toBe(
      i18n.t('auth_files.cooldown_reason_credential_quota')
    );
  });

  test('parses HTTP-prefixed OpenAI/Codex JSON errors and Google status errors', () => {
    const prefixed =
      'HTTP 429: {"error":{"type":"usage_limit_reached","message":"You have hit your usage limit."}}';
    const parsed = formatAuthFileStatusMessage(prefixed, i18n.t.bind(i18n));
    expect(parsed.label).toBe(i18n.t('auth_files.status_reason_usage_limit'));
    expect(parsed.detail).toBe('You have hit your usage limit.');

    const google = JSON.stringify({
      error: { code: 403, status: 'PERMISSION_DENIED', message: 'Caller lacks permission' },
    });
    const parsedGoogle = formatAuthFileStatusMessage(google, i18n.t.bind(i18n));
    expect(parsedGoogle.label).toBe(i18n.t('auth_files.status_reason_permission_denied'));
    expect(parsedGoogle.detail).toBe('Caller lacks permission');
  });

  test('humanizes unknown snake_case tokens without dumping raw underscores', () => {
    const unknownToken = formatAuthFileStatusMessage('upstream_circuit_open', i18n.t.bind(i18n));
    expect(unknownToken.label).toBe('Upstream circuit open');
    expect(unknownToken.detail).toBeNull();
  });

  test('leaves plain human-readable warnings untouched without adding a synthetic label', () => {
    const formatted = formatAuthFileStatusMessage('Token refresh timed out', i18n.t.bind(i18n));
    expect(formatted.label).toBeNull();
    expect(formatted.detail).toBe('Token refresh timed out');
    expect(formatAuthFileStatusTooltip(formatted)).toBe('Token refresh timed out');
  });
});
