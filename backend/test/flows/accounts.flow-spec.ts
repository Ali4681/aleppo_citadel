/**
 * Accounts, end to end through the API, on accounts this file creates (the seeded role accounts are left alone):
 *   admin: create a user with roles and neighbourhoods → first sign-in requires a password change → suspend (signed
 *     out, cannot sign in) → reactivate → reset password (temporary password, change required again);
 *   change password: the old token and the old password stop working;
 *   lockout: 5 wrong passwords lock the account (423, even with the right password) → an admin unlocks it.
 */
import { createTestApp, bearer, type TestApp } from '../support/app.js';

const STRONG = 'amber-river-lantern-42',
  NEWER = 'quiet-harbour-violet-77';

describe('flow: accounts and passwords', () => {
  let t: TestApp;
  let admin: Record<string, string>;
  let userId: string;
  const email = `flow.user.${Date.now()}@test.aleppo.local`;

  beforeAll(async () => {
    t = await createTestApp();
    admin = bearer(await t.token('system_admin'));
  });
  afterAll(async () => t?.close());

  it('an admin creates a user with roles and neighbourhoods; the first sign-in must change the password', async () => {
    const roles = (await t.http().get('/api/v1/admin/roles').set(admin).expect(200)).body as { id: string; key: string }[];
    const areas = (await t.http().get('/api/v1/neighborhoods').set(admin).expect(200)).body as { id: string; name: string }[];
    const created = await t
      .http()
      .post('/api/v1/admin/users')
      .set(admin)
      .send({
        email,
        name: 'Flow Engineer',
        password: STRONG,
        roleIds: [roles.find((role) => role.key === 'field_engineer')!.id],
        neighborhoodIds: [areas.find((area) => area.name === 'حي الكلاسة')!.id],
        allAreas: false,
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    userId = created.body.id;
    const signIn = await t.login(email, STRONG).expect(200);
    expect(signIn.body.passwordChangeRequired).toBe(true);
    const token = bearer(signIn.body.accessToken);
    // Only the routes open during a password change answer.
    expect((await t.http().get('/api/v1/assets/buildings').set(token)).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    const me = await t.http().get('/api/v1/auth/me').set(token).expect(200);
    expect(me.body.roles.map((role: { key: string }) => role.key)).toEqual(['field_engineer']);
    expect(me.body.allAreas).toBe(false);
    expect(me.body.districts).toEqual(['حي الكلاسة']);
    const changed = await t.http().post('/api/v1/me/change-password').set(token).send({ currentPassword: STRONG, newPassword: NEWER, confirmPassword: NEWER });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    // The token used for the change no longer works; the new password does, with no change required.
    expect((await t.http().get('/api/v1/auth/me').set(token)).status).toBe(401);
    expect((await t.login(email, STRONG)).status).toBe(401);
    const again = await t.login(email, NEWER).expect(200);
    expect(again.body.passwordChangeRequired).toBe(false);
    // Area-limited engineer (field_engineer has no areas.all): every building it lists is in its neighbourhood.
    const list = await t.http().get('/api/v1/assets/buildings?limit=50').set(bearer(again.body.accessToken)).expect(200);
    expect(new Set(list.body.data.map((row: { district: string }) => row.district))).toEqual(new Set(['حي الكلاسة']));
  });

  it('refuses a weak new password and a confirmation that does not match', async () => {
    const token = bearer((await t.login(email, NEWER).expect(200)).body.accessToken);
    for (const body of [
      { currentPassword: NEWER, newPassword: 'password1234', confirmPassword: 'password1234' },
      { currentPassword: NEWER, newPassword: 'amber-river-lantern-99', confirmPassword: 'amber-river-lantern-98' },
      { currentPassword: 'wrong-current-pass', newPassword: 'amber-river-lantern-99', confirmPassword: 'amber-river-lantern-99' },
    ])
      expect([400, 401, 403]).toContain((await t.http().post('/api/v1/me/change-password').set(token).send(body)).status);
    expect((await t.login(email, NEWER)).status).toBe(200);
  });

  it('suspending signs the user out and blocks sign-in; reactivating lets them back in', async () => {
    const token = bearer((await t.login(email, NEWER).expect(200)).body.accessToken);
    await t.http().post(`/api/v1/admin/users/${userId}/suspend`).set(admin).expect(200);
    expect((await t.http().get('/api/v1/auth/me').set(token)).status).toBe(401);
    expect((await t.login(email, NEWER)).status).toBe(401);
    await t.http().post(`/api/v1/admin/users/${userId}/reactivate`).set(admin).expect(200);
    expect((await t.login(email, NEWER)).status).toBe(200);
  });

  it('a password reset returns a temporary password once, signs the user out, and requires a change', async () => {
    const token = bearer((await t.login(email, NEWER).expect(200)).body.accessToken);
    const reset = await t.http().post(`/api/v1/admin/users/${userId}/reset-password`).set(admin).send({}).expect(200);
    expect(reset.body).toMatchObject({ reset: true, mustChangePassword: true });
    expect(typeof reset.body.temporaryPassword).toBe('string');
    expect((await t.http().get('/api/v1/auth/me').set(token)).status).toBe(401);
    expect((await t.login(email, NEWER)).status).toBe(401);
    const signIn = await t.login(email, reset.body.temporaryPassword).expect(200);
    expect(signIn.body.passwordChangeRequired).toBe(true);
    const fresh = (await t.http().get('/api/v1/admin/users').set(admin).expect(200)).body.find((user: { id: string }) => user.id === userId);
    expect(fresh.mustChangePassword).toBe(true);
    await t
      .http()
      .post('/api/v1/me/change-password')
      .set(bearer(signIn.body.accessToken))
      .send({ currentPassword: reset.body.temporaryPassword, newPassword: NEWER, confirmPassword: NEWER })
      .expect(200);
  });

  it('locks the account after 5 wrong passwords (even the right one is refused), until an admin unlocks it', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) statuses.push((await t.login(email, `wrong-password-${attempt}-x`)).status);
    expect(statuses).toEqual([401, 401, 401, 401, 423]);
    const blocked = await t.login(email, NEWER);
    expect(blocked.status).toBe(423);
    expect(blocked.body.code).toBe('ACCOUNT_LOCKED');
    const events = await t.prisma.securityEvent.findMany({ where: { targetId: userId }, select: { type: true } });
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(['LOGIN_FAILED', 'ACCOUNT_LOCKED', 'LOGIN_BLOCKED']));
    await t.http().post(`/api/v1/admin/users/${userId}/unlock`).set(admin).expect(200);
    expect((await t.login(email, NEWER)).status).toBe(200);
  });

  it('keeps at least one active system administrator', async () => {
    const adminId = (await t.prisma.user.findUniqueOrThrow({ where: { email: 'system.admin@test.aleppo.local' } })).id;
    const others = await t.prisma.user.count({ where: { id: { not: adminId }, isActive: true, roles: { some: { role: { key: 'system_admin' } } } } });
    if (others === 0) expect((await t.http().post(`/api/v1/admin/users/${adminId}/suspend`).set(admin)).status).toBe(409);
  });
});
