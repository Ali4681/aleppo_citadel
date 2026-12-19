/** Password rules (the phone's mirror of the API's policy) and money formatting. */
import { passwordProblem } from '../../../backend/src/auth/password-policy';
import { meetsPolicy, passwordRules, passwordServerError, passwordStrength, PASSWORD_MIN, tooShort } from '@/lib/password';
import { COMPACT_FROM, formatMoney, formatMoneyRange, formatMoneyText } from '@/lib/money';

const person = { name: 'Rami Haddad', email: 'rami.haddad@test.aleppo.local' };

describe('password rules', () => {
  it.each([
    'short-pw',
    'password1234',
    'abcdefghijklm',
    '123456789012',
    'rami-garden-lantern',
    'haddad-blue-river-9',
    'quiet-harbour-lantern-58',
    'كلمة-سر-طويلة-جدا',
    'Ünïcödé-ľetters-ok',
  ])('%s: the phone and the API agree', (password) => {
    const phoneOk = meetsPolicy(passwordRules(password, person, 'the-old-password'));
    expect(phoneOk).toBe(passwordProblem(password, person) === null);
  });

  it('counts characters, not UTF-16 units', () => {
    expect(PASSWORD_MIN).toBe(12);
    expect(tooShort('😀'.repeat(11))).toBe(true);
    expect(tooShort('😀'.repeat(12))).toBe(false);
  });

  it('the new password must differ from the current one', () => {
    expect(passwordRules('quiet-harbour-lantern-58', person, 'quiet-harbour-lantern-58').different).toBe(false);
  });

  it('nothing is judged on an empty field', () => {
    expect(passwordRules('', person)).toEqual({ length: false, common: false, name: false, different: false });
    expect(passwordStrength('', passwordRules('', person))).toBe('none');
  });

  it('strength: weak until the policy is met, strong from 16 characters', () => {
    expect(passwordStrength('short', passwordRules('short', person))).toBe('weak');
    expect(passwordStrength('amber-lantern', passwordRules('amber-lantern', person))).toBe('fair');
    expect(passwordStrength('quiet-harbour-lantern-58', passwordRules('quiet-harbour-lantern-58', person))).toBe('strong');
  });

  it('maps the API’s refusals to the field they belong to', () => {
    expect(passwordServerError('The current password is incorrect.', 400)).toEqual({ key: 'password.errors.currentWrong', field: 'current' });
    expect(passwordServerError('anything', 409)).toEqual({ key: 'password.errors.same', field: 'new' });
    expect(passwordServerError('Use at least 12 characters.', 400)?.key).toBe('password.errors.tooShort');
    expect(passwordServerError('This password is too common. Choose a less predictable one.', 400)?.key).toBe('password.errors.tooCommon');
    expect(passwordServerError('Do not use your name or e-mail address in the password.', 400)?.key).toBe('password.errors.hasName');
    expect(passwordServerError('Something else', 500)).toBeNull();
  });
});

describe('money', () => {
  const FSI = '⁨',
    PDI = '⁩';

  it('full amounts below 1,000,000 even when compact is asked', () => {
    expect(COMPACT_FROM).toBe(1_000_000);
    expect(formatMoneyText(999_999, 'USD', 'en', { compact: true })).toBe('$999,999');
    expect(formatMoneyText(3323.4, 'USD', 'en')).toBe('$3,323');
    expect(formatMoneyText(1_240_000, 'USD', 'en', { compact: true })).toMatch(/^\$1\.24\s?[mM]$/);
  });

  it('Western digits and no bidi marks in Arabic; SYP is never shown as a pound', () => {
    const arabic = formatMoneyText(3323, 'USD', 'ar');
    expect(arabic).toMatch(/3,323|3٬323/);
    expect(arabic).not.toMatch(/[٠-٩‎‏؜]/);
    expect(formatMoneyText(5000, 'SYP', 'en')).not.toContain('£');
    expect(formatMoneyText(Number.NaN, 'USD', 'en')).toBe('—');
  });

  it('each amount in its own isolate; a range is two isolated amounts', () => {
    expect(formatMoney(10, 'USD', 'en')).toBe(`${FSI}$10${PDI}`);
    expect(formatMoneyRange(10, 20, 'USD', 'en')).toBe(`${FSI}$10${PDI} – ${FSI}$20${PDI}`);
  });
});
