/**
 * The password policy as the forms show it. The API is the authority (backend src/auth/password-policy.ts: at least
 * 12 characters, not a common password, not the person's name or e-mail); the forms check the length on blur and
 * place the API's other refusals under the password field.
 */
import type { MessageKey } from '@/i18n/translate';

export const PASSWORD_MIN = 12;
/** Characters, not UTF-16 units, so Arabic and emoji count as the person sees them. */
export const passwordLength = (value: string) => [...value].length;
export const tooShort = (value: string) => passwordLength(value) < PASSWORD_MIN;

/** API refusals that belong under the new-password field. */
export const PASSWORD_FIELD_ERRORS: Record<string, MessageKey> = {
  'Use at least 12 characters.': 'access.password.tooShort',
  'This password is too common. Choose a less predictable one.': 'access.password.tooCommon',
  'Do not use your name or e-mail address in the password.': 'access.password.hasName',
};
