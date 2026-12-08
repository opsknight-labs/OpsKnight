import 'server-only';

import { cache } from 'react';
import prisma from '@/lib/prisma';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { incidentReadWhere, serviceReadWhere } from '@/lib/authorization-filters';
import type { AuthorizationActor } from '@/lib/authorization-policy';

export type AccessScopeMode = 'GLOBAL' | 'SCOPED' | 'NONE';

export type AccessContext = {
  mode: AccessScopeMode;
  canOperate: boolean;
  teamCount: number;
  serviceCount: number;
  incidentCount: number;
};

const readGlobalAccessContext = cache(async (canOperate: boolean): Promise<AccessContext> => {
  const [teamCount, serviceCount, incidentCount] = await Promise.all([
    prisma.team.count(),
    prisma.service.count(),
    prisma.incident.count(),
  ]);
  return { mode: 'GLOBAL', canOperate, teamCount, serviceCount, incidentCount };
});

const readScopedAccessContext = cache(
  async (
    userId: string,
    role: AuthorizationActor['role'],
    status: AuthorizationActor['status'],
    teamKey: string,
    elevatedKey: string,
    canOperate: boolean
  ): Promise<AccessContext> => {
    const teamIds = teamKey ? teamKey.split(',') : [];
    const elevatedIncidentIds = elevatedKey ? elevatedKey.split(',') : undefined;
    const actor: AuthorizationActor = {
      id: userId,
      role,
      status,
      teamIds,
      ...(elevatedIncidentIds ? { elevatedIncidentIds } : {}),
    };
    const [serviceCount, incidentCount] = await Promise.all([
      prisma.service.count({ where: serviceReadWhere(actor) }),
      prisma.incident.count({ where: incidentReadWhere(actor) }),
    ]);
    const teamCount = teamIds.length;
    return {
      mode: teamCount > 0 || serviceCount > 0 || incidentCount > 0 ? 'SCOPED' : 'NONE',
      canOperate,
      teamCount,
      serviceCount,
      incidentCount,
    };
  }
);

/** Canonical description of the population the current actor may see (request-deduplicated). */
export async function resolveAccessContext(actor: AuthorizationActor): Promise<AccessContext> {
  const canOperate = hasCapability(actor.role, CAPABILITIES.OPERATIONS_MANAGE);
  if (hasCapability(actor.role, CAPABILITIES.INCIDENT_READ_ALL)) {
    return readGlobalAccessContext(canOperate);
  }
  const teamKey = [...actor.teamIds].sort().join(',');
  const elevatedKey = actor.elevatedIncidentIds
    ? [...actor.elevatedIncidentIds].sort().join(',')
    : '';
  return readScopedAccessContext(
    actor.id,
    actor.role,
    actor.status,
    teamKey,
    elevatedKey,
    canOperate
  );
}
