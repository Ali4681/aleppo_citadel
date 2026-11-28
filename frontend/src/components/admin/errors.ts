/**
 * The API answers in English. Known messages and error codes map to a message key (a sentence with a next step, in
 * the interface language); anything else keeps the original text as a visible detail after a generic sentence.
 */
import type { MessageKey, MessageParams } from '@/i18n/translate';

type Translate = (key: MessageKey, params?: MessageParams) => string;
type Body = { code?: string; retryAfterMinutes?: number; fields?: string[]; records?: number } & Record<string, unknown>;

const KNOWN: Record<string, MessageKey> = {
  'Email or password is incorrect.': 'admin.apiError.badCredentials',
  'This account is inactive.': 'admin.apiError.inactive',
  'This session has been revoked. Sign in again.': 'admin.apiError.revoked',
  'Sign in to continue.': 'admin.apiError.revoked',
  'The current password is incorrect.': 'admin.apiError.currentPassword',
  'Choose a new password different from the current one.': 'admin.apiError.samePassword',
  'This email is already registered.': 'admin.apiError.emailTaken',
  'User was not found.': 'admin.apiError.userMissing',
  'This route has no access policy.': 'admin.apiError.noPolicy',
  'Building not found.': 'admin.apiError.buildingMissing',
  'Deleted building not found.': 'admin.apiError.deletedBuildingMissing',
  'Road not found.': 'admin.apiError.roadMissing',
  'Deleted road not found.': 'admin.apiError.deletedRoadMissing',
  'Utility network not found.': 'admin.apiError.networkMissing',
  'Delete or transfer the network nodes and segments before archiving this network.': 'admin.apiError.networkHasChildren',
  'Disconnect this node from its active segments before deleting it.': 'admin.apiError.nodeConnected',
  'Disconnect this node from its active segments before moving it to another network.': 'admin.apiError.nodeConnectedMove',
  'Segment endpoints must be active nodes in the selected utility network.': 'admin.apiError.segmentEndpoints',
  'The name arrived without readable letters. Send it as UTF-8 text.': 'admin.apiError.unreadableName',
  'Enter your current password to change the e-mail address.': 'console.profile.emailNeedsPassword',
  'The new password and its confirmation do not match.': 'console.profile.confirmMismatch',
  'Use at least 12 characters.': 'access.password.tooShort',
  'This password is too common. Choose a less predictable one.': 'access.password.tooCommon',
  'Do not use your name or e-mail address in the password.': 'access.password.hasName',
  'Choose at least one role.': 'access.users.chooseRole',
  'A role with this key already exists.': 'access.roles.keyTaken',
  'A neighbourhood with this name already exists.': 'access.settings.neighborhoodTaken',
  'An assessment needs at least one change.': 'access.assessment.noChanges',
  'Give a reason for the rejection (at least 3 characters).': 'access.review.reasonRequired',
  'Assessment not found.': 'access.assessment.missing',
};

/** Error codes the API sends with 403 and 409 answers. */
const CODES: Record<string, MessageKey> = {
  FORBIDDEN: 'access.error.forbidden',
  AREA_FORBIDDEN: 'access.error.area',
  PASSWORD_CHANGE_REQUIRED: 'access.error.passwordChange',
  LAST_ADMIN: 'access.error.lastAdmin',
  OWN_ADMIN_ROLE: 'access.error.ownAdminRole',
  OWN_ACCOUNT: 'access.error.ownAccount',
  ADMIN_ROLE_LOCKED: 'access.error.adminRoleLocked',
  SYSTEM_ROLE: 'access.error.systemRole',
  ROLE_IN_USE: 'access.error.roleInUse',
  ASSESSMENT_PENDING: 'access.error.assessmentPending',
  ASSESSMENT_LOCKED: 'access.error.assessmentLocked',
  OWN_ASSESSMENT: 'access.error.ownAssessment',
  ASSESSMENT_NOT_SUBMITTED: 'access.error.notSubmitted',
  RECORD_GONE: 'access.error.recordGone',
};
const GEOMETRY = /GeoJSON|geometry|Polygon|LineString|Point|coordinates|positions|ring/i;

/**
 * fallback is a full sentence key, e.g. admin.error.save. Unknown API text is never shown: it travels as error
 * detail that "Copy error details" puts on the clipboard for support (see ApiError in api.ts).
 */
export function apiErrorMessage(t: Translate, message: string, fallback: MessageKey, fallbackParams?: MessageParams, body?: Body): string {
  const code = body?.code;
  if (code === 'ACCOUNT_LOCKED') return t('access.error.locked', { minutes: Number(body?.retryAfterMinutes ?? 15) });
  if (code === 'FIELD_FORBIDDEN') return t('access.error.fields', { fields: (body?.fields ?? []).join(', ') });
  if (code === 'NEIGHBORHOOD_IN_USE') return t('access.error.neighborhoodInUse', { count: Number(body?.records ?? 0) });
  if (code && CODES[code]) return t(CODES[code]);
  const text = message.trim();
  if (KNOWN[text]) return t(KNOWN[text]);
  for (const part of text.split(/ · | (?=[A-Z])/)) if (KNOWN[part.trim()]) return t(KNOWN[part.trim()]);
  if (text && GEOMETRY.test(text)) return t('admin.apiError.geometry');
  return t(fallback, fallbackParams);
}
