import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { ChangeOwnPasswordDto, LoginDto } from './auth.dto.js';
import { CreateUserDto } from '../admin/admin.dto.js';
import { PASSWORD_HAS_NAME, PASSWORD_TOO_COMMON, PASSWORD_TOO_SHORT, passwordProblem } from './password-policy.js';

describe('password policy', () => {
  it('needs at least 12 characters (counted as characters, so Arabic counts correctly)', () => {
    expect(passwordProblem('abcDEF123!x')).toBe(PASSWORD_TOO_SHORT);
    expect(passwordProblem('Olive-grove-at-dawn')).toBeNull();
    expect(passwordProblem('حجر-البازلت-القديم')).toBeNull();
  });

  it.each([
    'password1234',
    'Password2024!',
    'P@ssw0rd2024',
    'qwertyuiop12',
    '123456789012',
    'aaaaaaaaaaaa',
    'abcabcabcabc',
    'welcome12345',
    'passwordpassword',
    'iloveyou2026',
    'Aleppo123456',
    'changeme!!!!',
  ])('refuses the common password %s', (value) => {
    expect(passwordProblem(value)).toBe(PASSWORD_TOO_COMMON);
  });

  it("refuses the person's e-mail name or own name inside the password", () => {
    expect(passwordProblem('hasan-likes-olives', { email: 'hasan@aleppo.local' })).toBe(PASSWORD_HAS_NAME);
    expect(passwordProblem('Mariam-river-7781', { name: 'Mariam Khoury' })).toBe(PASSWORD_HAS_NAME);
    expect(passwordProblem('stone-river-7781', { email: 'hasan@aleppo.local', name: 'Hasan Ali' })).toBeNull();
  });

  it('is enforced by the DTOs that set a password, and not at sign-in (old short passwords may still sign in)', async () => {
    const errors = async (cls: new () => object, body: object) =>
      (await validate(plainToInstance(cls, body))).flatMap((error) => Object.values(error.constraints ?? {}));
    expect(await errors(ChangeOwnPasswordDto, { currentPassword: 'x', newPassword: 'short', confirmPassword: 'short' })).toContain(PASSWORD_TOO_SHORT);
    expect(await errors(ChangeOwnPasswordDto, { currentPassword: 'x', newPassword: 'password1234', confirmPassword: 'password1234' })).toContain(
      PASSWORD_TOO_COMMON,
    );
    expect(await errors(CreateUserDto, { email: 'a@b.co', name: 'Name', password: '123456', roleIds: [] })).toContain(PASSWORD_TOO_SHORT);
    expect(await errors(LoginDto, { email: 'a@b.co', password: 'abc' })).toEqual([]);
  });
});
