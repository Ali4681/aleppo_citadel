import { registerDecorator, type ValidationOptions } from 'class-validator';

/**
 * Password policy: at least 12 characters, and not a common password. "Common" covers the well-known leaked
 * passwords, keyboard runs, sequences and one repeated character, also when they are padded with digits or symbols
 * at the ends ("Password2024!", "qwerty123456") or written with simple letter substitutions ("p@ssw0rd").
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_TOO_SHORT = `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
export const PASSWORD_TOO_COMMON = 'This password is too common. Choose a less predictable one.';
export const PASSWORD_HAS_NAME = 'Do not use your name or e-mail address in the password.';

const COMMON = new Set([
  'password',
  'passw0rd',
  'passwort',
  'motdepasse',
  'contrasena',
  'parola',
  'senha',
  'admin',
  'administrator',
  'root',
  'welcome',
  'welcomeback',
  'letmein',
  'changeme',
  'changethis',
  'default',
  'secret',
  'topsecret',
  'login',
  'access',
  'master',
  'superman',
  'batman',
  'spiderman',
  'iloveyou',
  'loveyou',
  'trustno1',
  'whatever',
  'nothing',
  'football',
  'baseball',
  'basketball',
  'soccer',
  'hockey',
  'princess',
  'sunshine',
  'shadow',
  'monkey',
  'dragon',
  'starwars',
  'pokemon',
  'freedom',
  'michael',
  'jennifer',
  'jordan',
  'hunter',
  'ranger',
  'buster',
  'charlie',
  'thomas',
  'robert',
  'daniel',
  'andrew',
  'joshua',
  'matthew',
  'ashley',
  'jessica',
  'mustang',
  'harley',
  'ferrari',
  'mercedes',
  'killer',
  'pepper',
  'ginger',
  'cookie',
  'chocolate',
  'summer',
  'winter',
  'spring',
  'autumn',
  'flower',
  'computer',
  'internet',
  'samsung',
  'apple',
  'google',
  'microsoft',
  'windows',
  'linux',
  'facebook',
  'youtube',
  'twitter',
  'instagram',
  'abcdef',
  'abcdefgh',
  'abcdefghijkl',
  'abcdefghijklmnop',
  'abc',
  'abcabc',
  'qwerty',
  'qwertyuiop',
  'qwertyuiopasdf',
  'asdfgh',
  'asdfghjkl',
  'zxcvbn',
  'zxcvbnm',
  'qazwsx',
  'qazwsxedc',
  '1qaz2wsx',
  '1q2w3e4r',
  '1q2w3e4r5t6y',
  'azerty',
  'qwertz',
  'aaaaaa',
  'iloveu',
  'blink182',
  'zaq12wsx',
  'mypassword',
  'yourpassword',
  'newpassword',
  'oldpassword',
  'temp',
  'temporary',
  'test',
  'testing',
  'tester',
  'guest',
  'user',
  'username',
  'demo',
  'sample',
  'example',
  'service',
  'system',
  'manager',
  'office',
  'company',
  'business',
  'support',
  'helpdesk',
  'security',
  'server',
  'database',
  'aleppo',
  'halab',
  'syria',
  'damascus',
  'citadel',
  'allah',
  'mohammed',
  'muhammad',
  'mohamed',
  'ahmad',
  'ahmed',
  'ali',
  'omar',
  'hassan',
  'hussein',
  'fatima',
  'mariam',
  'lebanon',
  'jordan',
  'egypt',
  'baghdad',
  'arabic',
  'salam',
  'habibi',
  'yallah',
  'insha',
  'inshallah',
  'mashallah',
  'bismillah',
  'alhamdulillah',
  'ramadan',
  'eid',
]);

/** Fold simple substitutions so "P@ssw0rd" reads as "password". */
const fold = (value: string) =>
  value.toLowerCase().replace(/[@4]/g, 'a').replace(/3/g, 'e').replace(/[1!|]/g, 'i').replace(/0/g, 'o').replace(/[5$]/g, 's').replace(/7/g, 't');

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'abcdefghijklmnopqrstuvwxyz'];
function isRun(value: string) {
  if (value.length < 4) return false;
  if (/^(.)\1+$/.test(value)) return true;
  for (const row of ROWS) {
    const reversed = [...row].reverse().join('');
    if (row.includes(value) || reversed.includes(value)) return true;
  }
  // "abcabcabcabc", "123123123123": one short block repeated.
  return /^(.{1,4})\1+$/.test(value);
}

/** The reason a password is refused, or null when it meets the policy. */
export function passwordProblem(password: string, person?: { email?: string | null; name?: string | null }): string | null {
  if (typeof password !== 'string' || [...password].length < PASSWORD_MIN_LENGTH) return PASSWORD_TOO_SHORT;
  const lower = password.toLowerCase();
  const core = lower.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  const candidates = new Set([lower, core, fold(lower), fold(core), lower.replace(/[^\p{L}\p{N}]/gu, '')]);
  for (const candidate of candidates) {
    if (!candidate || COMMON.has(candidate) || isRun(candidate)) return PASSWORD_TOO_COMMON;
    // A common word repeated or followed only by digits/symbols ("passwordpassword", "welcome2024").
    for (const word of COMMON) if (word.length >= 4 && candidate.replace(new RegExp(word, 'g'), '') === '') return PASSWORD_TOO_COMMON;
  }
  if (isRun(lower.replace(/[^\p{L}\p{N}]/gu, ''))) return PASSWORD_TOO_COMMON;
  const local = person?.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return PASSWORD_HAS_NAME;
  for (const part of (person?.name ?? '').toLowerCase().split(/\s+/)) if (part.length >= 4 && lower.includes(part)) return PASSWORD_HAS_NAME;
  return null;
}

/** class-validator: length and common-password checks (name/e-mail are checked in the service, which knows the user). */
export function IsStrongPassword(options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isStrongPassword',
      target: target.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => typeof value === 'string' && passwordProblem(value) === null,
        defaultMessage: (args) => passwordProblem(String(args?.value ?? '')) ?? PASSWORD_TOO_SHORT,
      },
    });
}
