// @vitest-environment node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUTO_AVATAR_FILES,
  getDefaultAvatar,
  isDefaultAvatar,
  resolveUserAvatarUrl,
} from '@/lib/avatar';
import { isSameAvatar } from '@/lib/avatar-presets';

describe('default avatar', () => {
  it('is stable for the same person and spreads across people', () => {
    expect(getDefaultAvatar('Ada', 'ada@example.com')).toBe(
      getDefaultAvatar('Ada', 'ada@example.com')
    );
    const seen = new Set(
      Array.from({ length: 200 }, (_, i) => getDefaultAvatar('x', `user${i}@example.com`))
    );
    expect(seen.size).toBeGreaterThan(15);
  });

  it('only auto-assigns bundled knight avatars flagged as automatic', () => {
    expect(AUTO_AVATAR_FILES.length).toBeGreaterThan(0);
    for (const file of AUTO_AVATAR_FILES) {
      expect(file).toMatch(/^knight\/[\w-]+$/);
      // Reads repo files named by our own constant, never by input.
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      expect(existsSync(join(process.cwd(), 'public/avatars', `${file}.svg`))).toBe(true);
    }
    for (let i = 0; i < 100; i++) {
      const url = getDefaultAvatar('Ada', `person-${i}@example.com`);
      expect(url).toMatch(/^\/avatars\/knight\/[\w-]+\.svg\?auto=1$/);
      expect(isDefaultAvatar(url)).toBe(true);
    }
  });

  it('upgrades legacy auto-assigned squire URLs to knights while preserving deliberate squire picks', () => {
    const upgraded = resolveUserAvatarUrl(
      '/avatars/squire/scout.svg?auto=1',
      'Dana Alpha',
      'user-alpha'
    );
    expect(upgraded).toMatch(/^\/avatars\/knight\/[\w-]+\.svg\?auto=1$/);
    expect(resolveUserAvatarUrl('/avatars/squire/paladin.svg', 'Dana Alpha', 'user-alpha')).toBe(
      '/avatars/squire/paladin.svg'
    );
  });

  it('treats a deliberate pick of the same picture as a custom avatar', () => {
    expect(isDefaultAvatar('/avatars/knight/sentinel.svg')).toBe(false);
    expect(
      isSameAvatar('/avatars/knight/sentinel.svg?auto=1', '/avatars/knight/sentinel.svg')
    ).toBe(true);
  });

  it('copes with empty input', () => {
    expect(getDefaultAvatar()).toMatch(/^\/avatars\//);
    expect(getDefaultAvatar('', '')).toMatch(/^\/avatars\//);
  });
});
