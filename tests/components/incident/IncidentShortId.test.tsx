import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CopyIdText } from '@/components/incident/detail/ShareMenu';

describe('incident short id', () => {
  it('uses the same #XXXXX form as the resolve toast and incident list (last five, upper case)', () => {
    const id = 'cmx4yyie0000abcheert';
    render(<CopyIdText id={id} />);
    expect(
      screen.getByRole('button', { name: `Copy incident ID #${id.slice(-5).toUpperCase()}` })
    ).toBeTruthy();
    expect(screen.getByRole('button').textContent).toBe('#HEERT');
  });
});
