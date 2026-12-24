import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const PROTECTED_API_PREFIXES = [
  'src/app/api/users/',
  'src/app/api/settings/',
  'src/app/api/admin/',
  'src/app/api/incidents/',
  'src/app/api/reports/',
  'src/app/api/dashboard/',
];

const AUTH_GUARD_PATTERN =
  /\b(getServerSession|getCurrentUser|getCurrentAuthorizationActor|getUserPermissions|authenticateApiKey|assertAdmin|assertAdminOrResponder|assertResponderOrAbove|assertAuditor|assertCapability|assertCan\w+|withV2Auth|requireAuth|requireApiAuth|requirePageAccess|requireTeamAccess|authorizeRequest|createIncidentStatusRoute)\b/;

describe('Private API route auth guard contract', () => {
  it('requires every route handler under protected prefixes to declare an auth check', () => {
    const repositoryRoot = process.cwd();
    const apiRoot = path.join(repositoryRoot, 'src/app/api');
    const routeFiles = ts.sys
      .readDirectory(apiRoot, ['.ts'])
      .filter(file => file.endsWith(`${path.sep}route.ts`));

    const missing: string[] = [];
    for (const absolutePath of routeFiles) {
      const relativePath = path.relative(repositoryRoot, absolutePath).split(path.sep).join('/');
      if (!PROTECTED_API_PREFIXES.some(prefix => relativePath.startsWith(prefix))) continue;
      const content = ts.sys.readFile(absolutePath) ?? '';
      if (!AUTH_GUARD_PATTERN.test(content)) {
        missing.push(relativePath);
      }
    }

    expect(
      missing,
      `Protected API routes must declare an authentication/authorization check:\n${missing.join('\n')}`
    ).toEqual([]);
  });
});
