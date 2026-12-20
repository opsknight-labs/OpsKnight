import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  admitMcpBearer,
  MCP_BAD_TOKEN_LIMIT,
  recordMcpBearerFailure,
  resetMcpAdmissionForTests,
} from '@/lib/mcp/auth/admission';

const requestFor = (ip: string) =>
  new Request('https://opsknight.test/mcp', {
    headers: { 'x-forwarded-for': ip },
  });

describe('MCP bad-token sliding-window limiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetMcpAdmissionForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetMcpAdmissionForTests();
  });

  it('does not reset active offender counts across minute boundaries', () => {
    vi.setSystemTime(new Date('2026-12-20T12:00:59.000Z'));
    const peer = requestFor('203.0.113.10');
    for (let i = 0; i < MCP_BAD_TOKEN_LIMIT; i += 1) {
      recordMcpBearerFailure(peer);
    }
    // Two seconds later crosses the wall-clock minute boundary, but is still inside 60s.
    vi.setSystemTime(new Date('2026-12-20T12:01:01.000Z'));
    expect(() => admitMcpBearer(peer)).toThrow(/MCP_RATE_LIMITED/);

    // Once the oldest failures age past 60s, the peer is admitted again.
    vi.setSystemTime(new Date('2026-12-20T12:02:00.000Z'));
    expect(() => admitMcpBearer(peer)).not.toThrow();
  });

  it('keeps tracking new offending peers even when the map is full', () => {
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
    for (let i = 0; i < 10_005; i += 1) {
      const a = Math.floor(i / 256);
      const b = i % 256;
      recordMcpBearerFailure(requestFor(`198.51.${a}.${b}`));
    }
    const newest = requestFor('203.0.113.250');
    for (let i = 0; i < MCP_BAD_TOKEN_LIMIT; i += 1) {
      recordMcpBearerFailure(newest);
    }
    expect(() => admitMcpBearer(newest)).toThrow(/MCP_RATE_LIMITED/);
  });
});
