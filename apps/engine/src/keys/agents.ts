import type { CoreConfig } from '@lanx/core';
import { agents, and, eq, inArray, type AgentRow, type Db } from '@lanx/db';
import { loadAgents } from '@lanx/feeds';
import { generatePrivateKey, privateKeyToAccount, type LocalAccount } from 'viem/accounts';
import type { Alert } from '../alerts';
import { errText, log } from '../log';
import { Vault } from './vault';

const DAY = 86_400_000;
const PENDING_CHECK_MS = 10_000;
const ACTIVE_CHECK_MS = 10 * 60_000;
/** A key nobody approved in a day is thrown away; a new request makes a new one. */
const PENDING_MAX_MS = DAY;

/**
 * Trading keys. Made here, sealed before they touch the database, never sent anywhere,
 * never used again once revoked or expired.
 */
export class Agents {
  private rows = new Map<string, AgentRow>();
  private checkedAt = new Map<string, number>();
  private busy = false;

  constructor(
    private db: Db,
    private vault: Vault,
    private cfg: CoreConfig,
    private apiUrl: string,
    private alert: Alert,
    private hasOpen: (user: string) => boolean,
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

  async step(now = Date.now()): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const list = await this.db.select().from(agents).where(inArray(agents.status, ['requested', 'pending', 'active', 'expiring']));
      const live = new Map<string, AgentRow>();
      for (const r of list) {
        try {
          const n = await this.one(r, now);
          if (n && (n.status === 'active' || n.status === 'expiring')) {
            const cur = live.get(n.userAddress);
            if (!cur || cur.createdAt < n.createdAt) live.set(n.userAddress, n);
          }
        } catch (e) {
          log('warn', 'key check failed', { agent: r.agentAddress, err: errText(e) });
          if (r.status === 'active' || r.status === 'expiring') live.set(r.userAddress, r);
        }
      }
      this.rows = live;
    } finally {
      this.busy = false;
    }
  }

  private async one(r: AgentRow, now: number): Promise<AgentRow | null> {
    if (r.status === 'requested') return this.make(r, now);
    const due = now - (this.checkedAt.get(r.id) ?? 0) > (r.status === 'pending' ? PENDING_CHECK_MS : ACTIVE_CHECK_MS);

    if (r.status === 'pending') {
      if (now - r.createdAt.getTime() > PENDING_MAX_MS) return this.retire(r, 'expired');
      if (!due) return r;
      this.checkedAt.set(r.id, now);
      if (!(await this.onHyperliquid(r))) return r;
      // A newer key replaces the older one, and the older one is never used again.
      await this.db.update(agents).set({ status: 'active' }).where(eq(agents.id, r.id));
      const old = await this.db.select().from(agents).where(and(eq(agents.userAddress, r.userAddress), inArray(agents.status, ['active', 'expiring'])));
      for (const o of old) if (o.id !== r.id) await this.retire(o, 'revoked');
      log('info', 'trading key active', { user: r.userAddress, agent: r.agentAddress });
      return { ...r, status: 'active' };
    }

    const end = r.validUntil?.getTime() ?? 0;
    if (now >= end) return this.retire(r, 'expired');
    if (due) {
      this.checkedAt.set(r.id, now);
      if (!(await this.onHyperliquid(r))) {
        if (this.hasOpen(r.userAddress)) await this.alert(`key:${r.id}`, 'a trading key was removed on Hyperliquid while positions are open');
        return this.retire(r, 'revoked');
      }
    }
    if (r.status === 'active' && end - now <= this.cfg.agentWarnDays * DAY) {
      await this.db.update(agents).set({ status: 'expiring' }).where(eq(agents.id, r.id));
      if (this.hasOpen(r.userAddress)) await this.alert(`keyend:${r.id}`, `a trading key with open positions ends in ${Math.ceil((end - now) / DAY)} days`);
      return { ...r, status: 'expiring' };
    }
    return r;
  }

  private async onHyperliquid(r: AgentRow): Promise<boolean> {
    const list = await loadAgents(r.userAddress, { baseUrl: this.apiUrl });
    return list.some((a) => a.address === r.agentAddress?.toLowerCase());
  }

  private async make(r: AgentRow, now: number): Promise<AgentRow> {
    const key = generatePrivateKey();
    const agentAddress = privateKeyToAccount(key).address.toLowerCase();
    const until = now + this.cfg.agentValidDays * DAY;
    const { blob, version } = this.vault.seal(key, Vault.aad(r.userAddress, agentAddress));
    const set = { agentAddress, encPrivateKey: blob, keyVersion: version, name: `lanx valid_until ${until}`, validUntil: new Date(until), status: 'pending' as const };
    await this.db.update(agents).set(set).where(eq(agents.id, r.id));
    return { ...r, ...set };
  }

  private async retire(r: AgentRow, status: 'revoked' | 'expired'): Promise<null> {
    await this.db.update(agents).set({ status, encPrivateKey: null }).where(eq(agents.id, r.id));
    this.checkedAt.delete(r.id);
    return null;
  }
}
