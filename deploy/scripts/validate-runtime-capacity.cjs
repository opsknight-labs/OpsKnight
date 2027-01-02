#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Loads .env file into environment if present, without overwriting existing keys.
 */
function loadDotenvIfPresent(filePath) {
  const target = filePath || process.env.DOTENV_CONFIG_PATH || path.join(process.cwd(), '.env');
  if (fs.existsSync(target)) {
    try {
      const content = fs.readFileSync(target, 'utf8');
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = trimmed.match(/^([\w.-]+)\s*=\s*(.*)?$/);
        if (match) {
          const key = match[1];
          let val = match[2] || '';
          if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
          ) {
            val = val.slice(1, -1);
          }
          if (process.env[key] === undefined) {
            process.env[key] = val;
          }
        }
      }
    } catch {
      // Ignore reading errors if unreadable
    }
  }
}

/**
 * Fail-closed parser for positive integer configuration values.
 */
function parseStrictPositiveInt(key, val, fallback) {
  if (val === undefined || val === null || val === '') {
    return fallback;
  }
  const trimmed = String(val).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid capacity configuration for ${key}: "${val}" is not a valid non-negative integer`
    );
  }
  const n = parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`Invalid capacity configuration for ${key}: "${val}" must be greater than 0`);
  }
  return n;
}

/**
 * Fail-closed parser for boolean configuration values.
 */
function parseStrictBoolean(key, val, fallback = false) {
  if (val === undefined || val === null || val === '') {
    return fallback;
  }
  const trimmed = String(val).trim().toLowerCase();
  if (trimmed === 'true' || trimmed === '1' || trimmed === 'yes') {
    return true;
  }
  if (trimmed === 'false' || trimmed === '0' || trimmed === 'no') {
    return false;
  }
  throw new Error(
    `Invalid capacity configuration for ${key}: "${val}" is not a recognized boolean ('true' or 'false')`
  );
}

/**
 * Validates database connection budget against configured limits.
 */
function calculateRuntimeCapacity(customEnv) {
  const env = customEnv || process.env;
  if (!customEnv || env === process.env) {
    loadDotenvIfPresent();
  }
  const rawMode = (env.OPSKNIGHT_RUNTIME_MODE || 'split').trim().toLowerCase();
  if (rawMode !== 'integrated' && rawMode !== 'split') {
    throw new Error(
      `Invalid capacity configuration for OPSKNIGHT_RUNTIME_MODE: "${env.OPSKNIGHT_RUNTIME_MODE}" is not recognized (must be "integrated" or "split")`
    );
  }
  const mode = rawMode;
  let pgbouncer = parseStrictBoolean(
    'PGBOUNCER_ENABLED',
    env.PGBOUNCER_ENABLED !== undefined ? env.PGBOUNCER_ENABLED : env.ENABLE_PGBOUNCER,
    false
  );
  if (!pgbouncer && env.WEB_DATABASE_URL && env.WEB_DATABASE_URL.includes('pgbouncer=true')) {
    pgbouncer = true;
  }
  if (!pgbouncer && env.COMPOSE_FILE && env.COMPOSE_FILE.includes('docker-compose.pgbouncer.yml')) {
    pgbouncer = true;
  }
  if (
    !pgbouncer &&
    env.SWARM_STACK_FILE &&
    env.SWARM_STACK_FILE.includes('docker-stack.pgbouncer.yml')
  ) {
    pgbouncer = true;
  }

  if (mode === 'integrated' && pgbouncer) {
    throw new Error(
      'Invalid capacity configuration: PgBouncer is only supported for split runtime mode. For integrated runtime, set PGBOUNCER_ENABLED=false.'
    );
  }

  const webReplicas = parseStrictPositiveInt(
    'WEB_REPLICAS',
    env.SWARM_REPLICAS_WEB || env.SWARM_WEB_REPLICAS || env.WEB_REPLICAS,
    1
  );
  const integratedReplicas = parseStrictPositiveInt(
    'INTEGRATED_REPLICAS',
    env.SWARM_REPLICAS_INTEGRATED ||
      env.SWARM_INTEGRATED_REPLICAS ||
      env.INTEGRATED_REPLICAS ||
      env.SWARM_REPLICAS_WEB ||
      env.SWARM_WEB_REPLICAS ||
      env.WEB_REPLICAS,
    1
  );
  let integratedLimit;
  if (mode === 'integrated') {
    try {
      integratedLimit = new URL(env.OPSKNIGHT_DATABASE_URL || env.DATABASE_URL).searchParams.get('connection_limit');
    } catch {
      // Deployments using secret files supply the pool size independently.
    }
  }
  const webPool = mode === 'integrated'
    ? parseStrictPositiveInt('DATABASE_POOL_SIZE_INTEGRATED', env.DATABASE_POOL_SIZE_INTEGRATED ||
        env.DATABASE_POOL_SIZE || integratedLimit || env.DATABASE_POOL_SIZE_WEB, 10)
    : parseStrictPositiveInt('DATABASE_POOL_SIZE_WEB', env.DATABASE_POOL_SIZE_WEB, 10);
  if (env.MCP_DATABASE_POOL_SIZE !== undefined && !/^\d+$/.test(String(env.MCP_DATABASE_POOL_SIZE).trim())) {
    throw new Error('MCP_DATABASE_POOL_SIZE must be an integer between 1 and 4');
  }
  const mcpPool = parseStrictPositiveInt('MCP_DATABASE_POOL_SIZE', env.MCP_DATABASE_POOL_SIZE, 2);
  if (mcpPool > 4) throw new Error('MCP_DATABASE_POOL_SIZE must be an integer between 1 and 4');
  // Lazy MCP pools still need reserved capacity: disabled endpoints can receive
  // requests, and web PgBouncer does not bound these direct connections.
  const mcpReplicas = mode === 'integrated' ? integratedReplicas : webReplicas;
  const mcpConnections = mcpReplicas * mcpPool;
  // Every HTTP process may warm a direct pool for SHADOW or ON policies.
  const lookupPool = parseStrictPositiveInt(
    'PREPAGING_LOOKUP_POOL_SIZE',
    env.PREPAGING_LOOKUP_POOL_SIZE || undefined,
    Math.min(8, Math.max(2, Math.ceil(webPool / 4)))
  );
  if (lookupPool > 32) throw new Error('PREPAGING_LOOKUP_POOL_SIZE must be between 1 and 32');
  const lookupConnections = mcpReplicas * lookupPool;

  const pgbouncerReplicas = parseStrictPositiveInt(
    'PGBOUNCER_REPLICAS',
    env.SWARM_REPLICAS_PGBOUNCER || env.SWARM_PGBOUNCER_REPLICAS || env.PGBOUNCER_REPLICAS,
    1
  );
  const pgbouncerPool = parseStrictPositiveInt(
    'PGBOUNCER_DEFAULT_POOL_SIZE',
    env.PGBOUNCER_DEFAULT_POOL_SIZE,
    10
  );
  const pgbouncerReserve = parseStrictPositiveInt(
    'PGBOUNCER_RESERVE_POOL_SIZE',
    env.PGBOUNCER_RESERVE_POOL_SIZE,
    5
  );

  const schedulerReplicas = parseStrictPositiveInt(
    'SCHEDULER_REPLICAS',
    env.SWARM_REPLICAS_SCHEDULER || env.SWARM_SCHEDULER_REPLICAS || env.SCHEDULER_REPLICAS,
    1
  );
  const schedulerPool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_SCHEDULER',
    env.DATABASE_POOL_SIZE_SCHEDULER,
    3
  );

  const generalReplicas = parseStrictPositiveInt(
    'GENERAL_WORKER_REPLICAS',
    env.SWARM_REPLICAS_GENERAL_WORKER ||
      env.SWARM_GENERAL_WORKER_REPLICAS ||
      env.GENERAL_WORKER_REPLICAS ||
      env.GENERAL_REPLICAS,
    1
  );
  const generalPool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_GENERAL_WORKER',
    env.DATABASE_POOL_SIZE_GENERAL_WORKER,
    5
  );

  const criticalReplicas = parseStrictPositiveInt(
    'CRITICAL_WORKER_REPLICAS',
    env.SWARM_REPLICAS_CRITICAL_WORKER ||
      env.SWARM_CRITICAL_WORKER_REPLICAS ||
      env.CRITICAL_WORKER_REPLICAS ||
      env.CRITICAL_REPLICAS,
    1
  );
  const criticalPool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_CRITICAL_WORKER',
    env.DATABASE_POOL_SIZE_CRITICAL_WORKER,
    5
  );

  const bulkReplicas = parseStrictPositiveInt(
    'BULK_WORKER_REPLICAS',
    env.SWARM_REPLICAS_BULK_WORKER ||
      env.SWARM_BULK_WORKER_REPLICAS ||
      env.BULK_WORKER_REPLICAS ||
      env.BULK_REPLICAS,
    1
  );
  const bulkPool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_BULK_WORKER',
    env.DATABASE_POOL_SIZE_BULK_WORKER,
    3
  );

  const runbookReplicas = parseStrictPositiveInt(
    'RUNBOOK_WORKER_REPLICAS',
    env.SWARM_REPLICAS_RUNBOOK_WORKER ||
      env.SWARM_RUNBOOK_WORKER_REPLICAS ||
      env.RUNBOOK_WORKER_REPLICAS ||
      env.RUNBOOK_REPLICAS,
    1
  );
  const runbookPool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_RUNBOOK_WORKER',
    env.DATABASE_POOL_SIZE_RUNBOOK_WORKER,
    3
  );

  const projectorReplicas = parseStrictPositiveInt(
    'STATUS_PROJECTOR_REPLICAS',
    env.SWARM_REPLICAS_STATUS_PROJECTOR ||
      env.SWARM_STATUS_PROJECTOR_REPLICAS ||
      env.STATUS_PROJECTOR_REPLICAS ||
      env.PROJECTOR_REPLICAS,
    1
  );
  const projectorPool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_STATUS_PROJECTOR',
    env.DATABASE_POOL_SIZE_STATUS_PROJECTOR,
    3
  );

  // Dedicated consumers always use direct DATABASE_URL connections, including
  // when web traffic is routed through PgBouncer. Integrated consumers share
  // their process's existing Prisma pool and require no additional pool.
  const ingestionReplicaValue =
    env.SWARM_REPLICAS_INGESTION_WORKER ||
    env.SWARM_INGESTION_WORKER_REPLICAS ||
    env.INGESTION_WORKER_REPLICAS;
  const ingestionReplicas =
    ingestionReplicaValue === '0'
      ? 0
      : parseStrictPositiveInt('INGESTION_WORKER_REPLICAS', ingestionReplicaValue, 0);
  let ingestionUrlPool;
  try {
    ingestionUrlPool = new URL(env.DATABASE_URL).searchParams.get('connection_limit');
  } catch {
    /* No datasource configured: use the Prisma default. */
  }
  const ingestionPool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_INGESTION_WORKER',
    env.DATABASE_POOL_SIZE_INGESTION_WORKER || env.DATABASE_POOL_SIZE || ingestionUrlPool,
    10
  );
  if (ingestionPool > 100)
    throw new Error('DATABASE_POOL_SIZE_INGESTION_WORKER must not exceed 100');
  const ingestionConnections = ingestionReplicas * ingestionPool;

  // Dedicated lane replicas have their own pool and a LISTEN session. An integrated
  // process instead runs the lane on a separate pool unless sharing is explicitly enabled.
  const intelligenceReplicaValue =
    env.SWARM_REPLICAS_INTELLIGENCE_WORKER ||
    env.SWARM_INTELLIGENCE_WORKER_REPLICAS ||
    env.INTELLIGENCE_WORKER_REPLICAS;
  const intelligenceReplicas =
    intelligenceReplicaValue === undefined || intelligenceReplicaValue === '0'
      ? 0
      : parseStrictPositiveInt('INTELLIGENCE_WORKER_REPLICAS', intelligenceReplicaValue, 0);
  const intelligencePool = parseStrictPositiveInt(
    'DATABASE_POOL_SIZE_INTELLIGENCE_WORKER',
    env.DATABASE_POOL_SIZE_INTELLIGENCE_WORKER,
    5
  );
  const lanePool = env.INTELLIGENCE_LANE_DATABASE_POOL_SIZE === '0' ? 0 : Math.max(2,
    parseStrictPositiveInt('INTELLIGENCE_LANE_DATABASE_POOL_SIZE', env.INTELLIGENCE_LANE_DATABASE_POOL_SIZE, 10));
  if (lanePool > 16) throw new Error('INTELLIGENCE_LANE_DATABASE_POOL_SIZE must be between 0 and 16');
  const integratedLaneConnections = mode === 'integrated' && !intelligenceReplicas
    ? integratedReplicas * lanePool : 0;
  const intelligenceConnections = intelligenceReplicas * (intelligencePool + 1) + integratedLaneConnections;
  const reserveValue = env.DATABASE_CONNECTION_RESERVE;
  const connectionReserve =
    reserveValue === '0'
      ? 0
      : parseStrictPositiveInt('DATABASE_CONNECTION_RESERVE', reserveValue, 0);

  const configuredMax = env.DATABASE_MAX_CONNECTIONS || env.DATABASE_MAX_APPLICATION_CONNECTIONS;
  const maxConnections = parseStrictPositiveInt('DATABASE_MAX_CONNECTIONS', configuredMax, 80);

  let webConnections = 0;
  if (mode === 'integrated') {
    webConnections = integratedReplicas * webPool;
  } else if (pgbouncer) {
    webConnections = pgbouncerReplicas * (pgbouncerPool + pgbouncerReserve);
  } else {
    webConnections = webReplicas * webPool;
  }

  const directWorkerConnections =
    mode === 'integrated'
      ? integratedReplicas + ingestionConnections + intelligenceConnections
      : ingestionConnections +
        intelligenceConnections +
        schedulerReplicas * (schedulerPool + 1) +
        generalReplicas * generalPool +
        criticalReplicas * criticalPool +
        bulkReplicas * bulkPool +
        runbookReplicas * runbookPool +
        projectorReplicas * projectorPool;

  const totalDemand =
    webConnections + directWorkerConnections + mcpConnections + lookupConnections + connectionReserve;
  const safe = totalDemand <= maxConnections;
  const headroom = maxConnections - totalDemand;

  return {
    mode,
    pgbouncer,
    webConnections,
    directWorkerConnections,
    mcpConnections,
    lookupConnections,
    totalDemand,
    connectionReserve,
    maxConnections,
    safe,
    headroom,
    breakdown: {
      lookup: { replicas: mcpReplicas, pool: lookupPool, total: lookupConnections },
      mcp: { replicas: mcpReplicas, pool: mcpPool, total: mcpConnections },
      intelligence: {
        replicas: integratedLaneConnections ? integratedReplicas : intelligenceReplicas,
        pool: integratedLaneConnections ? lanePool : intelligencePool,
        total: intelligenceConnections,
      },
      ingestionWorker: {
        replicas: ingestionReplicas,
        pool: ingestionPool,
        total: ingestionConnections,
      },
      web: {
        replicas: mode === 'integrated' ? integratedReplicas : webReplicas,
        pool: webPool,
        effective: webConnections,
      },
      pgbouncer:
        pgbouncer && mode === 'split'
          ? { replicas: pgbouncerReplicas, defaultPool: pgbouncerPool, reserve: pgbouncerReserve }
          : null,
      scheduler:
        mode === 'split'
          ? {
              replicas: schedulerReplicas,
              pool: schedulerPool,
              total: schedulerReplicas * (schedulerPool + 1),
              artifactMaintenanceConnections: schedulerReplicas,
            }
          : null,
      generalWorker:
        mode === 'split'
          ? {
              replicas: generalReplicas,
              pool: generalPool,
              total: generalReplicas * generalPool,
            }
          : null,
      criticalWorker:
        mode === 'split'
          ? {
              replicas: criticalReplicas,
              pool: criticalPool,
              total: criticalReplicas * criticalPool,
            }
          : null,
      bulkWorker:
        mode === 'split'
          ? {
              replicas: bulkReplicas,
              pool: bulkPool,
              total: bulkReplicas * bulkPool,
            }
          : null,
      runbookWorker:
        mode === 'split'
          ? {
              replicas: runbookReplicas,
              pool: runbookPool,
              total: runbookReplicas * runbookPool,
            }
          : null,
      statusProjector:
        mode === 'split'
          ? {
              replicas: projectorReplicas,
              pool: projectorPool,
              total: projectorReplicas * projectorPool,
            }
          : null,
    },
  };
}

function main() {
  try {
    loadDotenvIfPresent();
    for (let i = 2; i < process.argv.length; i++) {
      if ((process.argv[i] === '--compose' || process.argv[i] === '-f') && process.argv[i + 1]) {
        const composePath = process.argv[i + 1];
        if (fs.existsSync(composePath)) {
          const content = fs.readFileSync(composePath, 'utf8');
          if (content.includes('opsknight-intelligence-worker:')) {
            process.env.INTELLIGENCE_WORKER_REPLICAS ??= '1';
            process.env.DATABASE_POOL_SIZE_INTELLIGENCE_WORKER ||= '3';
          }
          if (content.includes('opsknight-ingestion-worker:')) {
            process.env.INGESTION_WORKER_REPLICAS ??= '1';
            process.env.DATABASE_POOL_SIZE_INGESTION_WORKER ||= '5';
          }
          if (content.includes('opsknight-pgbouncer:')) {
            process.env.PGBOUNCER_ENABLED = 'true';
          }
        }
      }
    }
    const analysis = calculateRuntimeCapacity(process.env);
    console.log(`\n=== OpsKnight Database Connection Budget Preflight ===`);
    console.log(
      `Topology Mode: ${analysis.mode} | PgBouncer: ${analysis.pgbouncer ? 'ENABLED' : 'DISABLED'}`
    );
    console.log(`Total Database Demand:      ${analysis.totalDemand} connections`);
    console.log(`Maximum Permitted Capacity: ${analysis.maxConnections} connections`);
    console.log(`Headroom / Safety Margin:   ${analysis.headroom} connections`);
    console.log(`\nBreakdown:`);
    console.log(`- Web Tier: ${JSON.stringify(analysis.breakdown.web)}`);
    console.log(`- Pre-paging Direct Pool: ${JSON.stringify(analysis.breakdown.lookup)}`);
    console.log(`- MCP Direct Pool: ${JSON.stringify(analysis.breakdown.mcp)}`);
    if (analysis.breakdown.pgbouncer) {
      console.log(`- PgBouncer: ${JSON.stringify(analysis.breakdown.pgbouncer)}`);
    }
    if (analysis.mode === 'split') {
      console.log(`- Scheduler: ${JSON.stringify(analysis.breakdown.scheduler)}`);
      console.log(`- General Worker: ${JSON.stringify(analysis.breakdown.generalWorker)}`);
      console.log(`- Critical Worker: ${JSON.stringify(analysis.breakdown.criticalWorker)}`);
      console.log(`- Bulk Worker: ${JSON.stringify(analysis.breakdown.bulkWorker)}`);
      console.log(`- Runbook Worker: ${JSON.stringify(analysis.breakdown.runbookWorker)}`);
      console.log(`- Status Projector: ${JSON.stringify(analysis.breakdown.statusProjector)}`);
      console.log(`- Direct Worker Total: ${analysis.directWorkerConnections} connections`);
    }

    console.log(`- Ingestion Worker: ${JSON.stringify(analysis.breakdown.ingestionWorker)}`);
    console.log(`- Reserved connections: ${analysis.connectionReserve}`);

    if (!analysis.safe) {
      console.error(
        `\n[FATAL CAPACITY MISMATCH] Demand (${analysis.totalDemand}) exceeds capacity (${analysis.maxConnections}) by ${Math.abs(analysis.headroom)} connections!\n`
      );
      process.exit(1);
    }

    console.log(`\n[OK] Database connection capacity budget validated successfully.\n`);
  } catch (err) {
    console.error(`\n[FATAL CAPACITY ERROR] ${err.message}\n`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  calculateRuntimeCapacity,
  parseStrictPositiveInt,
  parseStrictBoolean,
  loadDotenvIfPresent,
};
