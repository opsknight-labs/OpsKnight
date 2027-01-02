import { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/rbac';
import { isAppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { getCachedDashboardMetrics, getCachedRecentIncidents } from '@/lib/realtime-cache';
import {
  getRequestStreamAuthentication,
  hasSameStreamAuthorizationScope,
  resolveStreamAuthorization,
  resolveStreamAuthorizationCoalesced,
  type StreamAuthorization,
} from '@/lib/realtime-stream-authorization';
import {
  getRealtimeChangeGeneration,
  subscribeToRealtimeChanges,
} from '@/lib/realtime-change-control-plane';
import {
  isRealtimeDraining,
  recordRealtimeStreamClosed,
  registerRealtimeStream,
  type StreamCloseReason,
} from '@/lib/realtime-stream-registry';

const HEARTBEAT_MS = 15_000;
// Spread authorization rechecks so thousands of streams opened together do not re-validate in
// lockstep. The revocation bound stays below HEARTBEAT_MS + HEARTBEAT_JITTER_MS.
const HEARTBEAT_JITTER_MS = 2_000;
// A consumer that stops reading accumulates queued chunks in server memory. Past this depth the
// stream is closed; the client reconnects and re-reads authoritative state.
const MAX_QUEUED_CHUNKS = 64;

/**
 * Server-Sent Events (SSE) endpoint for real-time updates.
 *
 * `?mode=signal` subscribers (always-on displays) receive only compact `changed` generation
 * signals and heartbeats; they read incident data from their own authorized API. The default
 * mode additionally streams the legacy incident and metrics projections used across the console.
 */
export async function GET(req: NextRequest) {
  // A draining replica refuses new streams so load balancers and browsers move to a live one.
  if (isRealtimeDraining()) {
    return new Response('Server is shutting down', {
      status: 503,
      headers: { 'Retry-After': '5' },
    });
  }
  try {
    // Get current user for authorization
    const user = await getCurrentUser();
    const expectedTokenVersion = user.tokenVersion ?? 0;
    const streamAuthentication = await getRequestStreamAuthentication(req);
    const sessionJti = streamAuthentication?.sessionJti;
    const initialAuthorization = await resolveStreamAuthorization(
      user.id,
      expectedTokenVersion,
      sessionJti,
      streamAuthentication
    );
    if (!initialAuthorization) {
      return new Response('Unauthorized', { status: 401 });
    }
    let streamAuthorization: StreamAuthorization = initialAuthorization;
    const signalOnly =
      initialAuthorization.role === 'STAKEHOLDER' ||
      req.nextUrl.searchParams.get('mode') === 'signal';

    let cleanup: () => void = () => {};

    // Create a readable stream for SSE with change detection
    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        let isClosed = false;

        let heartbeatTimer: NodeJS.Timeout | null = null;
        let closeReason: StreamCloseReason = 'client';
        let unregister: () => void = () => {};
        let unsubscribeChanges: () => void = () => {};
        let isPolling = false;
        let pendingGeneration: string | null | undefined;

        cleanup = () => {
          if (!isClosed) recordRealtimeStreamClosed(closeReason);
          isClosed = true;
          unregister();
          unsubscribeChanges();
          if (heartbeatTimer) {
            clearTimeout(heartbeatTimer);
            heartbeatTimer = null;
          }
          try {
            controller.close();
          } catch (_error) {
            // Controller already closed, ignore
          }
        };

        // Track last sent metrics for change detection to reduce bandwidth
        let lastMetricsHash = '';
        let lastIncidentHash = '';

        // Send initial connection message
        const send = (data: string) => {
          if (!isClosed) {
            try {
              controller.enqueue(encoder.encode(`data: ${data}\n\n`));
              if ((controller.desiredSize ?? 0) < -MAX_QUEUED_CHUNKS) {
                logger.warn('realtime.slow_consumer_closed', {
                  component: 'api-realtime-stream',
                  userId: user.id,
                });
                closeReason = 'slow_consumer';
                cleanup();
              }
            } catch (error) {
              logger.error('Error sending SSE data', { component: 'api-realtime-stream', error });
              closeReason = 'error';
              cleanup();
            }
          }
        };

        // Send initial connection confirmation
        send(JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() }));

        const refreshProjection = async (generation: string | null, emitIncidentUpdates = true) => {
          if (isClosed) return;
          if (isPolling) {
            pendingGeneration = generation;
            return;
          }
          isPolling = true;
          // Lightweight, level-triggered invalidation signal for projections that reconcile
          // through their own authorized read path (e.g. the dashboard live feed).
          if (generation !== null && /^\d+$/.test(generation)) {
            send(
              JSON.stringify({ type: 'changed', generation, timestamp: new Date().toISOString() })
            );
          }
          if (signalOnly) {
            isPolling = false;
            return;
          }
          try {
            const incidentResult = await getCachedRecentIncidents(
              user.id,
              streamAuthorization.role,
              [...streamAuthorization.teamIds],
              lastIncidentHash || undefined,
              generation
            );

            if (incidentResult) {
              lastIncidentHash = incidentResult.hash;
              if (emitIncidentUpdates && incidentResult.data.length > 0) {
                send(
                  JSON.stringify({
                    type: 'incidents_updated',
                    incidents: incidentResult.data,
                    timestamp: new Date().toISOString(),
                  })
                );
              }
            }

            // Get dashboard metrics using cached query (reduces DB load by 80%)
            const metricsResult = await getCachedDashboardMetrics(
              user.id,
              streamAuthorization.role,
              [...streamAuthorization.teamIds],
              lastMetricsHash,
              generation
            );

            // Only send metrics if they've changed (cache handles change detection)
            if (metricsResult && metricsResult.changed) {
              lastMetricsHash = metricsResult.hash;
              send(
                JSON.stringify({
                  type: 'metrics_updated',
                  metrics: {
                    open: metricsResult.data.open,
                    acknowledged: metricsResult.data.acknowledged,
                    resolved24h: metricsResult.data.resolved,
                    highUrgency: metricsResult.data.critical,
                    mediumUrgency: metricsResult.data.mediumUrgency,
                    lowUrgency: metricsResult.data.lowUrgency,
                    active: metricsResult.data.active,
                    isClipped: metricsResult.data.isClipped,
                    retentionDays: metricsResult.data.retentionDays,
                    snoozed: metricsResult.data.snoozed,
                    suppressed: metricsResult.data.suppressed,
                    unassigned: metricsResult.data.unassigned,
                  },
                  timestamp: new Date().toISOString(),
                })
              );
            }
          } catch (error) {
            logger.error('SSE projection error', { component: 'api-realtime-stream', error });
            send(
              JSON.stringify({
                type: 'error',
                message: 'Failed to fetch updates',
                timestamp: new Date().toISOString(),
              })
            );
          } finally {
            isPolling = false;
            const pending = pendingGeneration;
            pendingGeneration = undefined;
            if (pending !== undefined && !isClosed) void refreshProjection(pending);
          }
        };

        req.signal.addEventListener('abort', cleanup, { once: true });
        if (req.signal.aborted) {
          cleanup();
          return;
        }
        unregister = registerRealtimeStream(signalOnly ? 'signal' : 'full', reason => {
          closeReason = reason;
          cleanup();
        });

        // Establish a durable generation baseline, load the initial projection,
        // then subscribe this connection to the process-wide change fanout.
        const initialGeneration = await getRealtimeChangeGeneration();
        await refreshProjection(initialGeneration, true);
        if (isClosed) return;
        unsubscribeChanges = subscribeToRealtimeChanges(
          'dashboard',
          initialGeneration,
          generation => refreshProjection(generation, true)
        );

        // Heartbeats keep proxies and session presence alive. Authorization and session
        // revocation are revalidated on every heartbeat (bounded delay <= 17s).
        const beat = async () => {
          if (isClosed) return;
          send(JSON.stringify({ type: 'heartbeat', timestamp: new Date().toISOString() }));
          try {
            const nextAuthorization = await resolveStreamAuthorizationCoalesced(
              user.id,
              expectedTokenVersion,
              sessionJti,
              streamAuthentication
            );
            if (
              !nextAuthorization ||
              !hasSameStreamAuthorizationScope(streamAuthorization, nextAuthorization)
            ) {
              send(JSON.stringify({ type: 'authorization_revoked' }));
              closeReason = 'revoked';
              cleanup();
              return;
            }
            streamAuthorization = nextAuthorization;
          } catch (error) {
            logger.warn('realtime.authorization_recheck_failed', {
              userId: user.id,
              error: error instanceof Error ? error.message : String(error),
            });
            // Fail closed: terminate the stream, but a failed recheck (e.g. a database blip) is
            // not a revocation, so the client reconnects instead of being signed out.
            closeReason = 'error';
            cleanup();
            return;
          }
          scheduleBeat();
        };
        const scheduleBeat = () => {
          if (isClosed) return;
          heartbeatTimer = setTimeout(
            () => void beat(),
            HEARTBEAT_MS + Math.floor(Math.random() * HEARTBEAT_JITTER_MS)
          );
        };
        scheduleBeat();

        // Clean up on client disconnect
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no', // Disable nginx buffering
      },
    });
  } catch (error) {
    if (isAppError(error)) {
      if (error.code === 'AUTHENTICATION_REQUIRED' || error.code === 'SESSION_REVOKED') {
        return new Response(error.userMessage, { status: 401 });
      }
      if (error.code === 'USER_DISABLED') {
        return new Response(error.userMessage, { status: 403 });
      }
    }
    logger.error('SSE stream error', { component: 'api-realtime-stream', error });
    return new Response('Internal Server Error', { status: 500 });
  }
}
