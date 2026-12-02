import { DEFAULT_CONFIG } from '@lanx/core';
import type { AgentRow } from '@lanx/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Agents, type AgentStore } from '../src/keys/agents';
import { Vault } from '../src/keys/vault';
import { DAY } from './helpers';

const NOW = Date.UTC(2026, 11, 3, 12);
const U = (n: number) => `0x${String(n).padStart(40, '0')}`;
const K = (n: number) => `0x${String(n).padStart(40, 'a')}`;
let asked = 0;
let onHl: Record<string, string[]> = {};
let down = false;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  asked = 0;
  onHl = {};
  down = false;
  vi.stubGlobal('fetch', async (_u: string, o: { body: string }) => {
    asked++;
    if (down) return new Response('{}', { status: 400 });
    const b = JSON.parse(o.body) as { user: string };
    return Response.json((onHl[b.user] ?? []).map((address) => ({ address, name: 'lanx', validUntil: NOW + 90 * DAY })));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const row = (n: number, over: Partial<AgentRow> = {}): AgentRow => ({
  id: `r${n}`, userAddress: U(n), agentAddress: K(n), encPrivateKey: Buffer.alloc(60), keyVersion: 1, name: 'lanx', validUntil: new Date(NOW + 90 * DAY), status: 'pending', createdAt: new Date(NOW), ...over,
});
function setup(rows: AgentRow[], open: string[] = []) {
  const store: AgentStore = {
    list: async (user) => rows.filter((r) => !['revoked', 'expired'].includes(r.status) && (!user || r.userAddress === user)).map((r) => ({ ...r })),
    set: async (id, v) => void Object.assign(rows.find((r) => r.id === id) as AgentRow, v),
  };
  const alerts: string[] = [];
  const a = new Agents(store, new Vault(Buffer.alloc(32, 7)), DEFAULT_CONFIG, { baseUrl: 'https://x', retries: 0 }, async (k) => void alerts.push(k), (u) => open.includes(u));
  const run = async (ms: number) => {
    for (let t = 0; t < ms; t += 3000) {
      await a.step(Date.now());
      await vi.advanceTimersByTimeAsync(3000);
    }
  };
  return { a, rows, alerts, run };
}

describe('trading keys', () => {
  it('makes a key as soon as it is asked for, without Hyperliquid', async () => {
    const { a, rows } = setup([row(1, { status: 'requested', agentAddress: null, encPrivateKey: null, keyVersion: null, validUntil: null })]);
    await a.step(NOW);
    expect(rows[0]).toMatchObject({ status: 'pending', keyVersion: 1 });
    expect(rows[0]?.agentAddress).toMatch(/^0x[0-9a-f]{40}$/);
    expect(asked).toBe(0);
  });

  it('a thousand keys that nobody approved cost nothing', async () => {
    const { run } = setup(Array.from({ length: 1000 }, (_, n) => row(n)));
    await run(60_000);
    expect(asked).toBe(0);
  });

  it('keys of accounts with no position cost nothing either', async () => {
    const { run } = setup(Array.from({ length: 1000 }, (_, n) => row(n, { status: 'active' })));
    await run(60_000);
    expect(asked).toBe(0);
  });

  it('an approved key starts to work when its owner opens', async () => {
    const { a, rows } = setup([row(1)]);
    onHl[U(1)] = [K(1)];
    expect(await a.ensure(U(1))).toBe(true);
    expect(rows[0]?.status).toBe('active');
    expect(a.usable(U(1), NOW)).toBe(NOW + 90 * DAY);
    expect(asked).toBe(1);
  });

  it('a key that was not approved does not work, and asking again at once costs nothing', async () => {
    const { a, rows } = setup([row(1)]);
    const first = a.ensure(U(1));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await first).toBe(false);
    const n = asked;
    expect(n).toBeLessThanOrEqual(2);
    expect(await a.ensure(U(1))).toBe(false);
    expect(asked).toBe(n);
    expect(rows[0]?.status).toBe('pending');
  });

  it('a working key is looked at again only after a while', async () => {
    const { a } = setup([row(1, { status: 'active' })]);
    onHl[U(1)] = [K(1)];
    await a.step(NOW);
    for (let n = 0; n < 5; n++) expect(await a.ensure(U(1))).toBe(true);
    expect(asked).toBe(1);
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(await a.ensure(U(1))).toBe(true);
    expect(asked).toBe(2);
  });

  it('a revoked key stops working when its owner opens', async () => {
    const { a, rows } = setup([row(1, { status: 'active' })]);
    await a.step(NOW);
    expect(await a.ensure(U(1))).toBe(false);
    expect(rows[0]).toMatchObject({ status: 'revoked', encPrivateKey: null });
  });

  it('a renewed key takes over and the old one is never used again', async () => {
    const { a, rows, run } = setup([row(1, { id: 'old', status: 'active', agentAddress: K(8), createdAt: new Date(NOW - 80 * DAY) }), row(1, { id: 'new', agentAddress: K(9) })], [U(1)]);
    onHl[U(1)] = [K(9)];
    await run(30_000);
    expect(rows.map((r) => [r.id, r.status])).toEqual([['old', 'revoked'], ['new', 'active']]);
    expect(rows[0]?.encPrivateKey).toBeNull();
    expect(a.usable(U(1), NOW)).not.toBeNull();
  });

  it('keys behind open positions are checked now and then, and a missing one raises an alert', async () => {
    const { run, alerts, rows } = setup([row(1, { status: 'active' })], [U(1)]);
    onHl[U(1)] = [K(1)];
    await run(60 * 60_000);
    expect(asked).toBeGreaterThanOrEqual(1);
    expect(asked).toBeLessThanOrEqual(3);
    onHl[U(1)] = [];
    await run(40 * 60_000);
    expect(rows[0]?.status).toBe('revoked');
    expect(alerts.some((k) => k.startsWith('key:'))).toBe(true);
  });

  it('Hyperliquid not answering never takes a key away', async () => {
    const { a, rows } = setup([row(1, { status: 'active' })]);
    await a.step(NOW);
    down = true;
    expect(await a.ensure(U(1))).toBe(true);
    expect(rows[0]?.status).toBe('active');
  });

  it('a refused order makes the engine look for the renewed key at once', async () => {
    const { a, rows, run } = setup([row(1, { id: 'old', status: 'active', agentAddress: K(8), createdAt: new Date(NOW - 80 * DAY) }), row(1, { id: 'new', agentAddress: K(9) })], [U(1)]);
    onHl[U(1)] = [K(8)];
    await run(15 * 60_000);
    onHl[U(1)] = [K(9)];
    a.suspect(U(1));
    const n = asked;
    await run(9000);
    expect(rows.map((r) => [r.id, r.status])).toEqual([['old', 'revoked'], ['new', 'active']]);
    // However many orders are refused, the looks stay rare.
    for (let k = 0; k < 100; k++) a.suspect(U(1));
    await run(3000);
    expect(asked - n).toBeLessThanOrEqual(2);
  });

  it('ends on time, warns before, and a forgotten request goes after three days', async () => {
    const { a, rows, alerts } = setup([row(1, { status: 'active', validUntil: new Date(NOW + 20 * DAY) }), row(2, { status: 'active', validUntil: new Date(NOW - 1) }), row(3, { createdAt: new Date(NOW - 3 * DAY - 1) })], [U(1)]);
    await a.step(NOW);
    expect(rows.map((r) => r.status)).toEqual(['expiring', 'expired', 'expired']);
    expect(alerts.some((k) => k.startsWith('keyend:'))).toBe(true);
  });
});
