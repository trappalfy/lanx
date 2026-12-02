import type { CoreConfig } from '@lanx/core';
import { agents, and, eq, inArray, type AgentRow, type Db } from '@lanx/db';
import { loadAgents, type FetchOpts, type HlAgent } from '@lanx/feeds';
import { generatePrivateKey, privateKeyToAccount, type LocalAccount } from 'viem/accounts';
import type { Alert } from '../alerts';
import { errText, log } from '../log';
import { Vault } from './vault';

const DAY = 86_400_000;
/** A key that was not used in three days is thrown away; a new request makes a new one. */
const PENDING_MAX_MS = 3 * DAY;
/** Behind an open position a renewed key has to take over soon, a working one is looked at now and then. */
const RENEWED_MS = 10_000;
const RENEWED_FOR_MS = 10 * 60_000;
const OPEN_CHECK_MS = 30 * 60_000;
/** Before an open: how old an answer may be, and how often a key that does not work is asked about. */
const ENSURE_MS = 10 * 60_000;
const ENSURE_AGAIN_MS = 10_000;
/** Hyperliquid shows a new key a moment after it is approved. */
const SHOWN_MS = 1500;

export interface AgentStore {
  /** Rows that may still be used, of one account or of all. */
  list(user?: string): Promise<AgentRow[]>;
  set(id: string, v: Partial<AgentRow>): Promise<void>;
}

export function dbAgents(db: Db): AgentStore {
  const alive = inArray(agents.status, ['requested', 'pending', 'active', 'expiring']);
  return {
    list: (user) => db.select().from(agents).where(user ? and(alive, eq(agents.userAddress, user)) : alive),
    async set(id, v) {
      await db.update(agents).set(v).where(eq(agents.id, id));
    },
  };
}

const works = (r: AgentRow): boolean => r.status === 'active' || r.status === 'expiring';

/**
 * Trading keys. Made here, sealed before they touch the database, never sent anywhere,
 * never used again once revoked or expired. Hyperliquid is asked about a key only when
 * its owner opens or has something open, so idle keys cost nothing.
 */
export class Agents {
  private rows = new Map<string, AgentRow>();
  /** Last answer from Hyperliquid, by account. */
  private asked = new Map<string, number>();
  private busy = false;
  /** Moves when a key changes, so a pass that started before does not undo it. */
  private version = 0;

  constructor(
    private store: AgentStore,
    private vault: Vault,
    private cfg: CoreConfig,
    private hl: FetchOpts,
    private alert: Alert,
    private hasOpen: (user: string) => boolean,
    /** For checks that can wait. */
    private hlLater: FetchOpts = hl,
  ) {}

  /** The working key of an account. */
  async signer(user: string): Promise<LocalAccount> {
    const r = this.rows.get(user);
    if (!r?.encPrivateKey || !r.agentAddress || r.keyVersion === null) throw new Error('no trading key');
    return privateKeyToAccount(this.vault.open(r.encPrivateKey, r.keyVersion, Vault.aad(user, r.agentAddress)) as `0x${string}`);
  }

  validUntil(user: string): number | null {
    return this.rows.get(user)?.validUntil?.getTime() ?? null;
  }

  /** The end of the key, or null when the account has none that works. */
  usable(user: string, now: number): number | null {
    const v = this.validUntil(user);
    return v !== null && v > now ? v : null;
  }

  /** Hyperliquid refused the key on an order: look at the next pass, whenever the last look was. */
  suspect(user: string): void {
    if (Date.now() - (this.asked.get(user) ?? 0) >= RENEWED_MS) this.asked.set(user, 0);
  }

  /** True when the account has a key that works; asked before every open. */
  async ensure(user: string): Promise<boolean> {
    const age = () => Date.now() - (this.asked.get(user) ?? 0);
    const mine = await this.store.list(user);
    const pending = mine.some((r) => r.status === 'pending');
    const ok = () => this.usable(user, Date.now()) !== null;
    if (age() < (pending || !ok() ? ENSURE_AGAIN_MS : ENSURE_MS)) return ok();
    if (mine.every((r) => r.status === 'requested')) return false;
    try {
      await this.ask(user, this.hl);
      if (!ok() && pending) {
        await new Promise((r) => setTimeout(r, SHOWN_MS));
        await this.ask(user, this.hl);
      }
    } catch (e) {
      log('warn', 'key check failed', { err: errText(e) });
    }
    return ok();
  }

  async step(now = Date.now()): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const version = this.version;
      const live = new Map<string, AgentRow>();
      const renewed = new Set<string>();
      for (const r of await this.store.list()) {
        try {
          const n = await this.one(r, now);
          if (!n) continue;
          if (n.status === 'pending' && this.hasOpen(n.userAddress) && now - n.createdAt.getTime() < RENEWED_FOR_MS) renewed.add(n.userAddress);
          if (!works(n)) continue;
          const cur = live.get(n.userAddress);
          if (!cur || cur.createdAt < n.createdAt) live.set(n.userAddress, n);
        } catch (e) {
          log('warn', 'key not handled', { agent: r.agentAddress, err: errText(e) });
          if (works(r)) live.set(r.userAddress, r);
        }
      }
      if (version === this.version) this.rows = live;
      for (const user of live.keys()) if (this.hasOpen(user)) this.behind(user, renewed.has(user) ? RENEWED_MS : OPEN_CHECK_MS, now);
      for (const user of renewed) if (!live.has(user)) this.behind(user, RENEWED_MS, now);
    } finally {
      this.busy = false;
    }
  }

  private behind(user: string, every: number, now: number): void {
    if (!this.asked.has(user) && every === OPEN_CHECK_MS) this.asked.set(user, now - Math.random() * OPEN_CHECK_MS);
    if (now - (this.asked.get(user) ?? 0) < every) return;
    void this.ask(user, every === RENEWED_MS ? this.hl : this.hlLater).catch((e: unknown) => log('warn', 'key check failed', { err: errText(e) }));
  }

  /** Reads the keys of an account from Hyperliquid and brings the rows in line. */
  private async ask(user: string, o: FetchOpts): Promise<void> {
    this.asked.set(user, Date.now());
    await this.apply(user, await loadAgents(user, o));
  }

  private async apply(user: string, onHl: HlAgent[]): Promise<void> {
    const there = (r: AgentRow) => onHl.some((a) => a.address === r.agentAddress?.toLowerCase());
    const mine = (await this.store.list(user)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    let current: AgentRow | null = null;
    for (const r of mine) {
      if (r.status === 'requested') continue;
      if (r.status === 'pending' && !there(r)) continue;
      if (current) {
        // A newer key replaces the older one, and the older one is never used again.
        await this.retire(r, 'revoked');
      } else if (there(r)) {
        if (r.status === 'pending') {
          await this.store.set(r.id, { status: 'active' });
          log('info', 'trading key active', { user, agent: r.agentAddress });
        }
        current = r.status === 'pending' ? { ...r, status: 'active' } : r;
      } else {
        if (this.hasOpen(user)) await this.alert(`key:${r.id}`, 'a trading key was removed on Hyperliquid while positions are open');
        await this.retire(r, 'revoked');
      }
    }
    this.version++;
    if (current) this.rows.set(user, current);
    else this.rows.delete(user);
  }

  private async one(r: AgentRow, now: number): Promise<AgentRow | null> {
    if (r.status === 'requested') return this.make(r, now);
    if (r.status === 'pending') return now - r.createdAt.getTime() > PENDING_MAX_MS ? this.retire(r, 'expired') : r;
    const end = r.validUntil?.getTime() ?? 0;
    if (now >= end) return this.retire(r, 'expired');
    if (r.status === 'active' && end - now <= this.cfg.agentWarnDays * DAY) {
      await this.store.set(r.id, { status: 'expiring' });
      if (this.hasOpen(r.userAddress)) await this.alert(`keyend:${r.id}`, `a trading key with open positions ends in ${Math.ceil((end - now) / DAY)} days`);
      return { ...r, status: 'expiring' };
    }
    return r;
  }

  private async make(r: AgentRow, now: number): Promise<AgentRow> {
    const key = generatePrivateKey();
    const agentAddress = privateKeyToAccount(key).address.toLowerCase();
    const until = now + this.cfg.agentValidDays * DAY;
    const { blob, version } = this.vault.seal(key, Vault.aad(r.userAddress, agentAddress));
    const set = { agentAddress, encPrivateKey: blob, keyVersion: version, name: `lanx valid_until ${until}`, validUntil: new Date(until), status: 'pending' as const };
    await this.store.set(r.id, set);
    return { ...r, ...set };
  }

  private async retire(r: AgentRow, status: 'revoked' | 'expired'): Promise<null> {
    await this.store.set(r.id, { status, encPrivateKey: null });
    return null;
  }
}
