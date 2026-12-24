import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createHmac, randomBytes } from 'node:crypto';
import { createPrismaClient } from '../../src/lib/db/create-client';

const db = createPrismaClient();
test.afterAll(async () => db.$disconnect());

test('SCIM administrator provisions, reviews bindings, rotates credentials and diagnoses activity', async ({
  page,
  request,
}, info) => {
  test.skip(!process.env.SCIM_E2E_BASE_URL, 'Requires an isolated SCIM fixture deployment.');
  if (new URL(process.env.DATABASE_URL!).pathname !== '/enterprise_scim_test')
    throw new Error('Use only the isolated SCIM database.');
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(process.env.SCIM_E2E_ADMIN_EMAIL!);
  await page.getByLabel('Password', { exact: true }).fill(process.env.SCIM_E2E_ADMIN_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
  await page.goto('/settings/system?section=scim');
  const section = page.getByRole('region', { name: 'SCIM Provisioning', exact: true });
  await expect(section.getByRole('heading', { name: 'SCIM Provisioning' })).toBeVisible();
  await section.getByRole('tab', { name: 'Connections', exact: true }).click();
  await expect(section.getByLabel('Connection name', { exact: true })).toBeEnabled();
  const name = `Browser SCIM ${info.project.name} ${Date.now()}`;
  await section.getByLabel('Connection name', { exact: true }).fill(name);
  await section.getByLabel('Provider', { exact: true }).click();
  await page.getByRole('option', { name: 'Microsoft Entra', exact: true }).click();
  await section.getByLabel('Save as a new connection', { exact: true }).check();
  await section.getByRole('button', { name: 'Save connection', exact: true }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Connection saved.' })).toBeVisible();
  await section.getByRole('tab', { name: 'Security', exact: true }).click();
  await section.getByLabel('Purpose', { exact: true }).fill('Browser verification');
  await section.getByRole('button', { name: 'Create replacement credential', exact: true }).click();
  const secretInput = section.getByLabel('One-time secret', { exact: true });
  await expect(secretInput).toBeVisible();
  const secret = await secretInput.inputValue();
  expect(secret.length).toBe(64);
  const headers = { authorization: `Bearer ${secret}`, 'content-type': 'application/scim+json' };
  const createdUser = await request.post('/api/scim/v2/Users', {
    headers,
    data: {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: `${Date.now()}-${info.project.name}@example.test`,
      externalId: `browser-user-${Date.now()}`,
      displayName: 'Browser directory user',
      name: { givenName: 'Browser', familyName: 'User' },
      active: true,
    },
  });
  expect(createdUser.status()).toBe(201);
  const user = await createdUser.json();
  const removedName = await request.patch(`/api/scim/v2/Users/${user.id}`, {
    headers,
    data: { Operations: [{ op: 'remove', path: 'displayName' }] },
  });
  expect(removedName.status()).toBe(200);
  expect(await removedName.json()).toMatchObject({ displayName: 'Browser User', active: true });
  const groupName = `Browser directory group ${Date.now()}`;
  const createdGroup = await request.post('/api/scim/v2/Groups', {
    headers,
    data: {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      displayName: groupName,
      externalId: `browser-group-${Date.now()}`,
      members: [{ value: user.id, type: 'User' }],
    },
  });
  expect(createdGroup.status()).toBe(201);
  const group = await createdGroup.json();
  await section.getByRole('button', { name: 'Hide secret permanently', exact: true }).click();
  await expect(secretInput).toBeHidden();
  await section.getByRole('tab', { name: 'Users & Groups', exact: true }).click();
  await section.getByRole('combobox', { name: 'Resource', exact: true }).click();
  await page.getByRole('option', { name: 'Groups', exact: true }).click();
  await section.getByLabel('Search', { exact: true }).fill(groupName);
  await expect(section.getByText(groupName, { exact: true })).toBeVisible();
  await section.getByRole('button', { name: 'Map system role', exact: true }).click();
  await section.getByRole('combobox', { name: 'OpsKnight system role', exact: true }).click();
  await page.getByRole('option', { name: 'Responder', exact: true }).click();
  await section.getByRole('button', { name: 'Preview role mapping', exact: true }).click();
  await expect(section.getByText(/1 group members; 1 accounts change/)).toBeVisible();
  await section.getByRole('button', { name: 'Apply role mapping', exact: true }).click();
  await expect(section.getByText('Role mapping saved. 1 accounts updated.')).toBeVisible();
  await expect(section.getByRole('listitem').filter({ hasText: groupName })).toContainText(
    'System role: RESPONDER'
  );
  expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
    role: 'RESPONDER',
    roleSource: 'SCIM',
  });
  // Return to User before the independent team-grant checks below: Responders
  // already have broader team visibility, so team detachment alone cannot deny it.
  await section.getByRole('combobox', { name: 'OpsKnight system role', exact: true }).click();
  await page.getByRole('option', { name: 'No role mapping', exact: true }).click();
  await section.getByRole('button', { name: 'Preview role mapping', exact: true }).click();
  await section.getByRole('button', { name: 'Apply role mapping', exact: true }).click();
  await expect(section.getByText('Role mapping saved. 1 accounts updated.')).toBeVisible();
  expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
    role: 'USER',
    roleSource: 'SCIM',
  });
  await section.getByRole('button', { name: 'Review team binding', exact: true }).click();
  await section
    .getByLabel('Find an operational team', { exact: true })
    .fill('SCIM browser operational');
  await section.getByRole('combobox', { name: 'Operational team', exact: true }).click();
  await page.getByRole('option', { name: 'SCIM browser operational', exact: true }).click();
  await section.getByRole('button', { name: 'Preview binding', exact: true }).click();
  await expect(
    section.getByText(
      /1 members added; 0 existing memberships removed; 0 grants transferred; 1 owners protected; 1 users’ sessions invalidated/
    )
  ).toBeVisible();
  await section.getByRole('button', { name: 'Approve this impact', exact: true }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Binding approved' })).toBeVisible();
  await expect(
    section.getByRole('button', { name: 'Approve this impact', exact: true })
  ).toBeHidden();
  await expect(section.getByRole('listitem').filter({ hasText: groupName })).toContainText(
    'SCIM browser operational'
  );
  const { id: operationalTeamId } = await db.team.findUniqueOrThrow({
    where: { name: 'SCIM browser operational' },
    select: { id: true },
  });
  // Exercise actual team authorization with the provisioned user's own API credential.
  const memberToken = `ok_test_${randomBytes(32).toString('base64url')}`;
  const signingSecret = process.env.API_KEY_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!signingSecret) throw new Error('Supply the disposable app API signing secret.');
  const memberKey = await db.apiKey.create({
    data: {
      userId: user.id,
      name: 'Disposable SCIM access-revocation certification',
      prefix: memberToken.slice(0, 12),
      scopes: ['teams:read'],
      tokenHash: createHmac('sha256', signingSecret)
        .update(`opsknight:api-key:v2:${memberToken}`)
        .digest('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  const memberHeaders = { authorization: `Bearer ${memberToken}` };
  const memberAccess = () =>
    request.get(`/api/v2/teams/${operationalTeamId}/members`, { headers: memberHeaders });
  expect((await memberAccess()).status()).toBe(200);
  await section.getByRole('button', { name: 'Detach binding', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await memberAccess()).status()).toBe(200);
  await section.getByRole('button', { name: 'Detach binding', exact: true }).click();
  await page.getByRole('button', { name: 'Unlink group', exact: true }).click();
  await expect(
    section.getByRole('status').filter({ hasText: 'Directory-owned access revoked' })
  ).toBeVisible();
  expect((await memberAccess()).status()).toBe(403);
  expect(await db.teamMember.count({ where: { teamId: operationalTeamId, userId: user.id } })).toBe(
    0
  );
  await section.getByRole('button', { name: 'Preview binding', exact: true }).click();
  await section.getByRole('button', { name: 'Approve this impact', exact: true }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Binding approved' })).toBeVisible();
  expect((await memberAccess()).status()).toBe(200);

  await section.getByRole('tab', { name: 'Activity', exact: true }).click();
  // Activity reads as sentences; search works by the label shown and by the action name.
  const linked = section.getByText('Group linked to a team', { exact: true });
  await section.getByLabel('Search', { exact: true }).fill('linked to a team');
  await expect(linked).toHaveCount(2);
  await expect(linked.first()).toBeVisible();
  await section.getByLabel('Search', { exact: true }).fill('binding.approved');
  await expect(linked).toHaveCount(2);
  await section.getByRole('tab', { name: 'Diagnostics', exact: true }).click();
  await expect(
    section.getByRole('heading', { name: 'Troubleshooting', exact: true })
  ).toBeVisible();
  await section.getByRole('button', { name: 'Compare local memberships', exact: true }).click();
  await expect(section.getByText(/0 missing operational members/)).toBeVisible();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const close = page.getByRole('button', { name: 'Close navigation menu', exact: true });
    if (await close.isVisible()) await close.click();
    await expect(section).toBeVisible();
    expect(await section.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath(`scim-${width}.png`), fullPage: true });
  }
  const accessibility = await new AxeBuilder({ page })
    .include('section[aria-label="SCIM Provisioning"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  // HTTP deletion revokes directory access while the team and manual owner survive.
  expect((await request.delete(`/api/scim/v2/Groups/${group.id}`, { headers })).status()).toBe(204);
  expect((await memberAccess()).status()).toBe(403);
  expect(await db.team.count({ where: { id: operationalTeamId } })).toBe(1);
  expect(await db.teamMember.count({ where: { teamId: operationalTeamId, role: 'OWNER' } })).toBe(
    1
  );
  await db.apiKey.update({ where: { id: memberKey.id }, data: { revokedAt: new Date() } });
  // Still at phone width: sections switch through the section picker, not the tab row.
  await section.getByRole('button', { name: 'SCIM sections: Diagnostics', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Security', exact: true }).click();
  await section.getByRole('button', { name: 'Revoke credential', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await request.get('/api/scim/v2/Users', { headers })).status()).toBe(200);
  await section.getByRole('button', { name: 'Revoke credential', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Revoke credential', exact: true })
    .click();
  await expect(
    section.getByRole('status').filter({ hasText: 'Credential revoked immediately.' })
  ).toBeVisible();
  expect((await request.get('/api/scim/v2/Users', { headers })).status()).toBe(401);
});
