import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PasswordUpdate from '@/components/console/login/PasswordUpdate';
import { translate } from '@/i18n/translate';
import { apiError, route } from '../support/api';
import { userFor } from '../support/fixtures';
import { renderSignedIn } from '../support/render';
import { server } from '../support/server';

const person = userFor('field_engineer', { name: 'Rami Test', mustChangePassword: true });
const STRONG = 'quiet-harbour-lantern-58';

function setup(onChanged = vi.fn()) {
  const rendered = renderSignedIn('en', person, (request) => <PasswordUpdate user={person} request={request} onChanged={onChanged} onSignOut={vi.fn()} />);
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  return { ...rendered, onChanged, field };
}

describe('PasswordUpdate', () => {
  it('keeps the button disabled until the policy is met and the confirmation matches', async () => {
    const { user, field } = setup();
    await waitFor(() => expect(field('update-currentPassword')).toBeInTheDocument());
    const save = screen.getByRole('button', { name: translate('en', 'access.passwordUpdate.submit') });
    expect(save).toBeDisabled();
    await user.type(field('update-currentPassword'), 'old-password-1');
    await user.type(field('update-newPassword'), 'short');
    await user.type(field('update-confirmPassword'), 'short');
    expect(save).toBeDisabled();
    await user.clear(field('update-newPassword'));
    await user.type(field('update-newPassword'), 'rami-test-garden-9');
    await user.clear(field('update-confirmPassword'));
    await user.type(field('update-confirmPassword'), 'rami-test-garden-9');
    expect(save).toBeDisabled(); // contains the person's name
    await user.clear(field('update-newPassword'));
    await user.type(field('update-newPassword'), STRONG);
    await user.clear(field('update-confirmPassword'));
    await user.type(field('update-confirmPassword'), STRONG);
    expect(save).toBeEnabled();
  });

  it('sends the three fields the API expects and hands over the new token', async () => {
    const next = { ...person, mustChangePassword: false };
    let sent: unknown;
    server.use(
      route('post', '/me/change-password', ({ body }) => {
        sent = body;
        return { accessToken: 'token-2', user: next };
      }),
    );
    const { user, field, onChanged } = setup();
    await waitFor(() => expect(field('update-currentPassword')).toBeInTheDocument());
    await user.type(field('update-currentPassword'), 'old-password-1');
    await user.type(field('update-newPassword'), STRONG);
    await user.type(field('update-confirmPassword'), STRONG);
    await user.click(screen.getByRole('button', { name: translate('en', 'access.passwordUpdate.submit') }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(next, 'token-2'));
    expect(sent).toEqual({ currentPassword: 'old-password-1', newPassword: STRONG, confirmPassword: STRONG });
  });

  it('a wrong current password is marked on that field', async () => {
    server.use(route('post', '/me/change-password', () => apiError(400, 'The current password is incorrect.')));
    const { user, field } = setup();
    await waitFor(() => expect(field('update-currentPassword')).toBeInTheDocument());
    await user.type(field('update-currentPassword'), 'not-it-at-all');
    await user.type(field('update-newPassword'), STRONG);
    await user.type(field('update-confirmPassword'), STRONG);
    await user.click(screen.getByRole('button', { name: translate('en', 'access.passwordUpdate.submit') }));
    expect(await screen.findByText(translate('en', 'admin.apiError.currentPassword'))).toBeInTheDocument();
    expect(field('update-currentPassword')).toHaveFocus();
  });

  it('a policy refusal from the API is shown in the interface language', async () => {
    server.use(route('post', '/me/change-password', () => apiError(400, ['This password is too common. Choose a less predictable one.'])));
    const { user, field } = setup();
    await waitFor(() => expect(field('update-currentPassword')).toBeInTheDocument());
    await user.type(field('update-currentPassword'), 'old-password-1');
    await user.type(field('update-newPassword'), STRONG);
    await user.type(field('update-confirmPassword'), STRONG);
    await user.click(screen.getByRole('button', { name: translate('en', 'access.passwordUpdate.submit') }));
    expect(await screen.findByText(translate('en', 'access.password.tooCommon'))).toBeInTheDocument();
  });
});
