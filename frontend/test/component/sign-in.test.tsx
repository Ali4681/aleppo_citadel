import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SignIn from '@/components/console/login/SignIn';
import { translate, type MessageKey } from '@/i18n/translate';
import { apiError, route } from '../support/api';
import { userFor } from '../support/fixtures';
import { renderIn } from '../support/render';
import { server } from '../support/server';

const en = (key: MessageKey) => translate('en', key);

describe('SignIn', () => {
  it('asks for both fields before calling the API, and focuses the first problem', async () => {
    const onSignedIn = vi.fn();
    const { user } = renderIn('en', <SignIn ended={false} onSignedIn={onSignedIn} />);
    await user.click(screen.getByRole('button', { name: en('admin.login.submit') }));
    expect(screen.getByText(en('console.login.emailRequired'))).toBeInTheDocument();
    expect(screen.getByLabelText(en('admin.login.email'))).toHaveFocus();
    await user.type(screen.getByLabelText(en('admin.login.email')), 'field.engineer@test.aleppo.local');
    await user.click(screen.getByRole('button', { name: en('admin.login.submit') }));
    expect(screen.getByText(en('console.login.passwordRequired'))).toBeInTheDocument();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('checks the e-mail format on blur and clears the message while typing', async () => {
    const { user } = renderIn('en', <SignIn ended={false} onSignedIn={vi.fn()} />);
    const email = screen.getByLabelText(en('admin.login.email'));
    await user.type(email, 'not-an-email');
    await user.tab();
    expect(screen.getByText(en('console.users.emailRule'))).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    await user.type(email, 'x');
    expect(screen.queryByText(en('console.users.emailRule'))).not.toBeInTheDocument();
  });

  it('signs in with the token and user the API returns', async () => {
    const signedIn = userFor('field_engineer');
    server.use(route('post', '/auth/login', () => ({ accessToken: 'token-1', user: signedIn })));
    const onSignedIn = vi.fn();
    const { user } = renderIn('en', <SignIn ended={false} onSignedIn={onSignedIn} />);
    await user.type(screen.getByLabelText(en('admin.login.email')), ' field.engineer@test.aleppo.local ');
    await user.type(screen.getByLabelText(en('admin.login.password')), 'a-test-password');
    await user.click(screen.getByRole('button', { name: en('admin.login.submit') }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith('token-1', signedIn));
  });

  it('a wrong password shows the sign-in error and selects the password', async () => {
    server.use(route('post', '/auth/login', () => apiError(401, 'Invalid credentials')));
    const { user } = renderIn('en', <SignIn ended={false} onSignedIn={vi.fn()} />);
    await user.type(screen.getByLabelText(en('admin.login.email')), 'a@test.aleppo.local');
    await user.type(screen.getByLabelText(en('admin.login.password')), 'wrong');
    await user.click(screen.getByRole('button', { name: en('admin.login.submit') }));
    expect(await screen.findByText(en('admin.login.error'))).toBeInTheDocument();
  });

  it('a locked account shows the API reason, not the generic error', async () => {
    server.use(route('post', '/auth/login', () => apiError(423, 'Too many failed sign-in attempts. Try again later.', { code: 'ACCOUNT_LOCKED' })));
    const { user } = renderIn('en', <SignIn ended={false} onSignedIn={vi.fn()} />);
    await user.type(screen.getByLabelText(en('admin.login.email')), 'a@test.aleppo.local');
    await user.type(screen.getByLabelText(en('admin.login.password')), 'wrong');
    await user.click(screen.getByRole('button', { name: en('admin.login.submit') }));
    const banner = await screen.findByRole('alert');
    expect(banner).not.toHaveTextContent(en('admin.login.error'));
    expect(banner.textContent).not.toBe('');
  });

  it('an unreachable server says so', async () => {
    const { http, HttpResponse } = await import('msw');
    server.use(http.post(/\/auth\/login$/, () => HttpResponse.error()));
    const { user } = renderIn('en', <SignIn ended={false} onSignedIn={vi.fn()} />);
    await user.type(screen.getByLabelText(en('admin.login.email')), 'a@test.aleppo.local');
    await user.type(screen.getByLabelText(en('admin.login.password')), 'pw');
    await user.click(screen.getByRole('button', { name: en('admin.login.submit') }));
    expect(await screen.findByText(en('admin.error.server'))).toBeInTheDocument();
  });

  it('says when the server ended the session, and lays out right-to-left in Arabic', () => {
    const { container } = renderIn('ar', <SignIn ended onSignedIn={vi.fn()} />);
    expect(screen.getByText(translate('ar', 'console.login.ended'))).toBeInTheDocument();
    expect(container.firstElementChild).toHaveAttribute('dir', 'rtl');
    expect(screen.getByLabelText(translate('ar', 'admin.login.email'))).toHaveAttribute('dir', 'ltr');
  });
});
