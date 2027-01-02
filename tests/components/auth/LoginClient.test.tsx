import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { signIn } from 'next-auth/react';

vi.mock('next-auth/react', () => ({ signIn: vi.fn() }));
vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} />,
}));
vi.mock('@/components/auth/HelloGreeting', () => ({ default: () => <>Welcome</> }));

import LoginClient from '@/app/login/LoginClient';

function renderLogin(options: { ssoEnabled: boolean; localAuthEnabled: boolean }) {
  return render(
    <LoginClient
      callbackUrl="/"
      ssoEnabled={options.ssoEnabled}
      ssoProviderType="okta"
      ssoProviderLabel="Company SSO"
      localAuthEnabled={options.localAuthEnabled}
    />
  );
}

describe('desktop login authentication methods', () => {
  it('keeps SSO available when local credentials are disabled', () => {
    renderLogin({ ssoEnabled: true, localAuthEnabled: false });

    expect(screen.getByRole('button', { name: 'Continue with Company SSO' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('you@company.com')).not.toBeInTheDocument();
    expect(screen.queryByText(/^or$/i)).not.toBeInTheDocument();
  });

  it('shows both methods and a divider when both are enabled', () => {
    renderLogin({ ssoEnabled: true, localAuthEnabled: true });

    expect(screen.getByRole('button', { name: 'Continue with Company SSO' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('you@company.com')).toBeInTheDocument();
    expect(screen.getByText(/^or$/i)).toBeInTheDocument();
  });

  it('shows an explicit error when no authentication method is available', () => {
    renderLogin({ ssoEnabled: false, localAuthEnabled: false });

    expect(screen.getByRole('alert')).toHaveTextContent('No authentication method is available');
  });

  it('renders a high-contrast dismissible X button on error banner and clears error on click', () => {
    render(
      <LoginClient
        callbackUrl="/"
        ssoEnabled={true}
        localAuthEnabled={true}
        errorCode="CredentialsSignin"
      />
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Incorrect email or password');

    const dismissBtn = screen.getByRole('button', { name: 'Dismiss error' });
    expect(dismissBtn).toBeInTheDocument();
    // Theme tokens keep the dismiss control legible in light and dark.
    expect(dismissBtn.className).toContain('border-destructive/30');
    expect(dismissBtn.className).toContain('text-destructive');
    expect(dismissBtn.className).toContain('focus-visible:ring-destructive/50');

    fireEvent.click(dismissBtn);
    expect(screen.queryByText('Incorrect email or password')).not.toBeInTheDocument();
  });

  it('renders a high-contrast dismissible X button on password set success alert', () => {
    render(
      <LoginClient callbackUrl="/" ssoEnabled={true} localAuthEnabled={true} passwordSet={true} />
    );

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Password set successfully');

    const dismissBtn = screen.getByRole('button', { name: 'Dismiss message' });
    expect(dismissBtn).toBeInTheDocument();
    expect(dismissBtn.className).toContain('border-input/70');
    expect(dismissBtn.className).toContain('text-foreground');

    fireEvent.click(dismissBtn);
    expect(screen.queryByText('Password set successfully')).not.toBeInTheDocument();
  });

  it('explains a specific SSO rejection with its reference and next step', () => {
    render(
      <LoginClient
        callbackUrl="/"
        ssoEnabled={true}
        localAuthEnabled={false}
        errorCode="SSO_LINK_NOT_APPROVED"
        errorReference="a1b2c3d4e5f6"
        administratorsNotified
      />
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Your administrator needs to approve your first SSO sign-in');
    expect(alert).toHaveTextContent('Reference a1b2c3d4e5f6');
    expect(alert).toHaveTextContent('Your administrators have been notified');
    expect(
      screen.getByRole('button', { name: 'Copy details for your administrator' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      expect.stringContaining('#sso_link_not_approved')
    );
  });

  it('tells people why an earlier session ended', () => {
    render(
      <LoginClient
        callbackUrl="/"
        ssoEnabled={true}
        localAuthEnabled={false}
        endedReason="SESSION_REVOKED_BY_POLICY"
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'Your organization changed how you sign in'
    );
  });

  it('ignores session-end reasons that are not allow-listed', () => {
    render(
      <LoginClient
        callbackUrl="/"
        ssoEnabled={true}
        localAuthEnabled={false}
        endedReason="<script>"
      />
    );

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('does not claim administrators were notified when no request was recorded', () => {
    render(
      <LoginClient
        callbackUrl="/"
        ssoEnabled={true}
        localAuthEnabled={false}
        errorCode="SSO_LINK_NOT_APPROVED"
      />
    );
    const alert = screen.getByRole('alert');
    expect(alert).not.toHaveTextContent('have been notified');
    expect(alert).toHaveTextContent('Ask an administrator to approve your SSO access');
  });

  it('renders an accessible h1 heading and clears Caps Lock on keyup and blur', () => {
    renderLogin({ ssoEnabled: false, localAuthEnabled: true });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Welcome');

    const passwordInput = screen.getByPlaceholderText('Enter your password');
    fireEvent.keyDown(passwordInput, { modifierCapsLock: true });
    expect(screen.getByText('Caps Lock is ON')).toBeInTheDocument();

    fireEvent.keyUp(passwordInput, { modifierCapsLock: false });
    expect(screen.queryByText('Caps Lock is ON')).not.toBeInTheDocument();

    fireEvent.keyDown(passwordInput, { modifierCapsLock: true });
    expect(screen.getByText('Caps Lock is ON')).toBeInTheDocument();
    fireEvent.blur(passwordInput);
    expect(screen.queryByText('Caps Lock is ON')).not.toBeInTheDocument();
  });

  it('shows green redirecting success state on the SSO button while waiting for the provider', async () => {
    vi.mocked(signIn).mockResolvedValueOnce(undefined);
    renderLogin({ ssoEnabled: true, localAuthEnabled: true });

    fireEvent.click(screen.getByRole('button', { name: 'Continue with Company SSO' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Redirecting to Company SSO' })).toBeDisabled();
    });
    const successButton = screen.getByRole('button', { name: 'Redirecting to Company SSO' });
    expect(successButton).toHaveTextContent('Redirecting to Company SSO...');
    expect(successButton.className).toContain('bg-status-ok');
    expect(successButton.className).toContain('disabled:opacity-100');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  it('resets the SSO button and shows an error when SSO initiation fails', async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new Error('SSO sign-in timed out. Please try again.'));
    renderLogin({ ssoEnabled: true, localAuthEnabled: false });

    fireEvent.click(screen.getByRole('button', { name: 'Continue with Company SSO' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'SSO sign-in timed out. Please try again.'
      );
    });
    expect(screen.getByRole('button', { name: 'Continue with Company SSO' })).toBeEnabled();
  });

  it('resets the SSO button when restored from bfcache via pageshow', async () => {
    vi.mocked(signIn).mockResolvedValueOnce(undefined);
    renderLogin({ ssoEnabled: true, localAuthEnabled: false });

    fireEvent.click(screen.getByRole('button', { name: 'Continue with Company SSO' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Redirecting to Company SSO' })).toBeDisabled();
    });

    const pageShowEvent = new Event('pageshow');
    Object.defineProperty(pageShowEvent, 'persisted', { value: true });
    act(() => {
      window.dispatchEvent(pageShowEvent);
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Continue with Company SSO' })).toBeEnabled();
    });
  });

  it('shows inline validation errors when submitting empty credentials', () => {
    renderLogin({ ssoEnabled: false, localAuthEnabled: true });

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
  });

  it('uses a higher-contrast border for the unchecked remember me box', () => {
    renderLogin({ ssoEnabled: false, localAuthEnabled: true });

    const checkbox = screen.getByRole('checkbox', { name: /remember me/i });
    expect(checkbox.querySelector('span')?.className).toContain('border-foreground/35');
  });
});
