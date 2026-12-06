import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  InlineSectionWorkspace,
  SectionPane,
  SectionTabWorkspace,
} from '@/components/settings/layout/SectionTabWorkspace';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

describe('SectionTabWorkspace & InlineSectionWorkspace Back history', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/settings/security');
  });

  it('pushes section history in InlineSectionWorkspace and restores selected section on popstate Back', () => {
    const pushStateSpy = vi.spyOn(window.history, 'pushState');

    render(
      <InlineSectionWorkspace
        label="Security sections"
        defaultSectionId="credentials"
        items={[
          { id: 'credentials', label: 'Password' },
          { id: 'sessions', label: 'Signed-in sessions' },
          { id: 'sso', label: 'SSO & provisioning' },
        ]}
      >
        <SectionPane ids={['credentials']}>
          <div>Password panel</div>
        </SectionPane>
        <SectionPane ids={['sessions']}>
          <div>Sessions panel</div>
        </SectionPane>
        <SectionPane ids={['sso']}>
          <div>SSO panel</div>
        </SectionPane>
      </InlineSectionWorkspace>
    );

    expect(screen.getByText('Password panel')).toBeVisible();

    fireEvent.click(screen.getByRole('link', { name: 'Signed-in sessions' }));
    expect(screen.getByText('Sessions panel')).toBeVisible();
    expect(pushStateSpy).toHaveBeenCalledWith(null, '', '/settings/security#sessions');

    fireEvent.click(screen.getByRole('link', { name: 'SSO & provisioning' }));
    expect(screen.getByText('SSO panel')).toBeVisible();
    expect(pushStateSpy).toHaveBeenCalledWith(null, '', '/settings/security#sso');

    // Press Back -> #sessions
    window.history.replaceState(null, '', '/settings/security#sessions');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(screen.getByText('Sessions panel')).toBeVisible();

    // Press Back -> initial /settings/security without hash -> #credentials default
    window.history.replaceState(null, '', '/settings/security');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(screen.getByText('Password panel')).toBeVisible();
  });

  it('pushes section history in SectionTabWorkspace and restores default section on popstate Back', () => {
    window.history.replaceState(null, '', '/settings/system');
    const pushStateSpy = vi.spyOn(window.history, 'pushState');

    render(
      <SectionTabWorkspace
        navLabel="System sections"
        defaultSectionId="general"
        groups={[
          {
            label: 'Core',
            sections: [
              { id: 'general', label: 'General', icon: 'settings' },
              { id: 'sso', label: 'Single Sign-On', icon: 'shield' },
            ],
          },
        ]}
      >
        <SectionPane ids={['general']}>
          <div>General content</div>
        </SectionPane>
        <SectionPane ids={['sso']}>
          <div>SSO content</div>
        </SectionPane>
      </SectionTabWorkspace>
    );

    expect(screen.getByText('General content')).toBeVisible();

    fireEvent.click(screen.getByRole('link', { name: /Single Sign-On/i }));
    expect(screen.getByText('SSO content')).toBeVisible();
    expect(pushStateSpy).toHaveBeenCalledWith(null, '', '/settings/system#sso');

    window.history.replaceState(null, '', '/settings/system');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(screen.getByText('General content')).toBeVisible();
  });
});
