/**
 * The password policy as the app shows it. The API is the authority (backend src/auth/password-policy.ts and
 * profile.service.ts: at least 12 characters, not a common password, not the person's name or e-mail, and not the
 * current password). passwordRules() mirrors those checks so the form can tick them off while typing; the API's
 * refusal still wins. Ported as is from the dashboard (frontend/src/components/console/password.ts): keep the three
 * copies in step.
 */
import type { MessageKey } from './i18n';

export const PASSWORD_MIN = 12;
/** Characters, not UTF-16 units, so Arabic and emoji count as the person sees them. */
export const passwordLength = (value: string) => [...value].length;
export const tooShort = (value: string) => passwordLength(value) < PASSWORD_MIN;

// ── Mirror of backend src/auth/password-policy.ts (keep the two in step) ──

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
  return /^(.{1,4})\1+$/.test(value);
}

function isCommon(password: string) {
  const lower = password.toLowerCase();
  const core = lower.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  const candidates = new Set([lower, core, fold(lower), fold(core), lower.replace(/[^\p{L}\p{N}]/gu, '')]);
  for (const candidate of candidates) {
    if (!candidate || COMMON.has(candidate) || isRun(candidate)) return true;
    for (const word of COMMON) if (word.length >= 4 && candidate.replace(new RegExp(word, 'g'), '') === '') return true;
  }
  return isRun(lower.replace(/[^\p{L}\p{N}]/gu, ''));
}

function hasName(password: string, person?: { email?: string | null; name?: string | null } | null) {
  const lower = password.toLowerCase();
  const local = person?.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return true;
  return (person?.name ?? '')
    .toLowerCase()
    .split(/\s+/)
    .some((part) => part.length >= 4 && lower.includes(part));
}

export type PasswordRules = { length: boolean; common: boolean; name: boolean; different: boolean };

/** Each rule, true when met. "common" and "name" are only judged once there is something to judge. */
export function passwordRules(password: string, person?: { email?: string | null; name?: string | null } | null, current = ''): PasswordRules {
  const filled = password.length > 0;
  return {
    length: !tooShort(password),
    common: filled && !isCommon(password),
    name: filled && !hasName(password, person),
    different: filled && password !== current,
  };
}
export const meetsPolicy = (rules: PasswordRules) => rules.length && rules.common && rules.name && rules.different;

/**
 * A rough strength for the meter, on top of the policy: weak until every rule is met; then fair, or strong with
 * 16+ characters or three kinds of character (lower, upper, digit, symbol) across 14+.
 */
export function passwordStrength(password: string, rules: PasswordRules): 'none' | 'weak' | 'fair' | 'strong' {
  if (!password) return 'none';
  if (!meetsPolicy(rules)) return 'weak';
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}]/u].filter((pattern) => pattern.test(password)).length;
  const length = passwordLength(password);
  return length >= 16 || (kinds >= 3 && length >= 14) ? 'strong' : 'fair';
}

/** The API's refusals (POST /me/change-password) as message keys, and the field they belong to. */
export function passwordServerError(message: string, status: number): { key: MessageKey; field: 'current' | 'new' | null } | null {
  if (message.includes('current password is incorrect')) return { key: 'password.errors.currentWrong', field: 'current' };
  if (status === 409 || message.includes('different from the current')) return { key: 'password.errors.same', field: 'new' };
  if (message.includes('at least 12 characters')) return { key: 'password.errors.tooShort', field: 'new' };
  if (message.includes('too common')) return { key: 'password.errors.tooCommon', field: 'new' };
  if (message.includes('name or e-mail')) return { key: 'password.errors.hasName', field: 'new' };
  if (message.includes('do not match')) return { key: 'password.errors.mismatch', field: null };
  return null;
}
