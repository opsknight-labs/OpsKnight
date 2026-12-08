-- Replace previously auto-assigned Squire avatars (?auto=1) with bundled Knight avatars,
-- leaving deliberate manual picks untouched.
UPDATE "User"
SET "avatarUrl" = (ARRAY[
    '/avatars/knight/sentinel.svg?auto=1',
    '/avatars/knight/crusader.svg?auto=1',
    '/avatars/knight/paladin.svg?auto=1',
    '/avatars/knight/warden.svg?auto=1',
    '/avatars/knight/ranger.svg?auto=1',
    '/avatars/knight/vanguard.svg?auto=1',
    '/avatars/knight/bastion.svg?auto=1',
    '/avatars/knight/royal.svg?auto=1',
    '/avatars/knight/direwolf.svg?auto=1',
    '/avatars/knight/lion.svg?auto=1',
    '/avatars/knight/stag.svg?auto=1',
    '/avatars/knight/rose.svg?auto=1',
    '/avatars/knight/sun.svg?auto=1',
    '/avatars/knight/kingsguard.svg?auto=1',
    '/avatars/knight/valkyrie.svg?auto=1',
    '/avatars/knight/duchess.svg?auto=1',
    '/avatars/knight/huntress.svg?auto=1',
    '/avatars/knight/ice-queen.svg?auto=1',
    '/avatars/knight/shield-maiden.svg?auto=1'
  ])[1 + (abs(hashtext(lower("email"))::bigint) % 19)::int]
WHERE "avatarUrl" IS NULL
   OR "avatarUrl" = ''
   OR "avatarUrl" LIKE '/avatars/squire/%.svg?auto=1';
