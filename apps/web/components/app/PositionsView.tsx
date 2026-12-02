'use client';

import Link from 'next/link';
import { countdown, ERR, yearsBetween, type CloseReason } from '@lanx/core';
import { useAccount } from 'wagmi';
import { displayName, fmtPct, fmtPx, fmtSize, fmtUsd } from '@/lib/format';
import { KindIcon } from '@/components/payoff/KindIcon';
import { PayoffRays } from '@/components/payoff/PayoffRays';
import { useLiveCtx, useMarkets, useNow } from '@/lib/client/live';
import { decimal, useIntent, usePositions, useSignedIn, useSignIn } from '@/lib/client/trade';
import { toast } from '@/lib/client/toasts';
import { useConnectWallet } from '@/lib/client/wallet';
import type { PositionView } from '@/lib/types';
import { BudgetBar } from './BudgetBar';
import styles from './positions.module.css';

const LABEL = { up: 'Up', down: 'Down', both: 'Both' };
const REASON: Record<CloseReason, string> = {
  expiry: 'Expired',
  floor: 'Closed at floor',
  user: 'Closed by you',
  liquidation: 'Liquidated',
  agent_expiry: 'Key expired',
  admin: 'Closed by Lanx',
};

function Card({ p, now }: { p: PositionView; now: number | null }) {
  const intent = useIntent();
  const live = useLiveCtx(p.coin);
  const markets = useMarkets();
  const spot = live?.mark ?? markets.data?.find((m) => m.coin === p.coin)?.mark ?? null;
  // At the very end there is still a range to show.
  const left = now === null ? NaN : Math.max(yearsBetween(now, Date.parse(p.expiry)), 1e-6);
  const busy = intent.isPending || p.status === 'closing';
  const send = (action: 'close' | 'resync') =>
    intent.mutate({ action, coin: p.coin, dex: p.dex, kind: p.kind, strike: decimal(p.strike), expiry: Math.floor(Date.parse(p.expiry) / 1000), budget: decimal(p.budgetUsd, 2), maxSizeX: '1' });

  return (
    <article className={`glass ${styles.card}`} data-attention={p.status === 'attention'}>
      <header>
        <h3>
          {displayName(p.coin)}{' '}
          <em className={styles.kind}>
            <KindIcon kind={p.kind} />
            {LABEL[p.kind]}
          </em>
        </h3>
        <p className={`mono ${p.pnlUsd < 0 ? 'num-down' : 'num-up'} ${styles.pnl}`}>{fmtUsd(p.pnlUsd)}</p>
      </header>
      <dl>
        <div>
          <dt>Strike</dt>
          <dd>{fmtPx(p.strike)}</dd>
        </div>
        <div>
          <dt>Expires in</dt>
          <dd>{now ? countdown(now, Date.parse(p.expiry)) : '–'}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>
            {fmtSize(p.q)}
            {p.shrinks > 0 && <small>resized</small>}
          </dd>
        </div>
      </dl>
      <PayoffRays
        variant="mini"
        kind={p.kind}
        coin={p.coin}
        spot={spot ?? NaN}
        strike={p.strike}
        size={p.q}
        budget={p.budgetUsd}
        sigmaSqrtT={p.sigmaUsed * Math.sqrt(left)}
        status={(spot === null && !markets.isError) || now === null ? 'loading' : undefined}
        className={styles.rays}
      />
      <div className={styles.used}>
        <p>
          Budget used <b className="mono">{fmtPct(Math.max(0, p.lossUsd / p.budgetUsd), 0, false)}</b> of {fmtUsd(p.budgetUsd, 0)}
        </p>
        <BudgetBar used={p.lossUsd / p.budgetUsd} />
        {p.shrinks > 0 && <p className={styles.resized}>Resized to protect your budget</p>}
      </div>
      {p.status === 'attention' && <p className={styles.warn}>{ERR.attention(displayName(p.coin))}</p>}
      <footer>
        <Link href={`/app/ledger?position=${p.id}`}>Actions</Link>
        {p.status === 'attention' && (
          <button type="button" className={`btn btn-ghost ${styles.small}`} disabled={busy} onClick={() => send('resync')}>
            Resync
          </button>
        )}
        <button type="button" className={`btn btn-ghost ${styles.small}`} disabled={busy} onClick={() => send('close')}>
          {busy ? 'Closing…' : 'Close'}
        </button>
      </footer>
    </article>
  );
}

export function PositionsView() {
  const { isConnected } = useAccount();
  const connect = useConnectWallet();
  const signedIn = useSignedIn();
  const signIn = useSignIn();
  const q = usePositions();
  const now = useNow(10_000);
  const all = q.data ?? [];
  const open = all.filter((p) => p.status !== 'closed');
  const closed = all.filter((p) => p.status === 'closed');
  const sum = (f: (p: PositionView) => number, a: PositionView[]) => a.reduce((s, p) => s + f(p), 0);

  if (!isConnected || !signedIn)
    return (
      <div className={styles.page}>
        <h1 className="display">Positions</h1>
        <p className={styles.intro}>{isConnected ? 'Sign in to see the positions of this wallet.' : 'Connect a wallet to see its positions.'}</p>
        {isConnected ? (
          <button type="button" className="btn btn-primary" onClick={() => signIn().catch((e: Error) => toast(e.message.split('\n')[0] as string, 'bad'))}>
            Sign in
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={connect}>
            Connect wallet
          </button>
        )}
      </div>
    );

  return (
    <div className={styles.page}>
      <h1 className="display">Positions</h1>
      <dl className={styles.totals}>
        <div>
          <dt>Open budget</dt>
          <dd>{fmtUsd(sum((p) => p.budgetUsd, open))}</dd>
        </div>
        <div>
          <dt>Unrealized PnL</dt>
          <dd>{fmtUsd(sum((p) => p.pnlUsd, open))}</dd>
        </div>
        <div>
          <dt>Fees paid</dt>
          <dd>{fmtUsd(sum((p) => p.feesUsd, all))}</dd>
        </div>
        <div>
          <dt>Funding</dt>
          <dd>{fmtUsd(sum((p) => p.fundingUsd, all))}</dd>
        </div>
      </dl>

      {open.length > 0 ? (
        <div className={styles.cards}>
          {open.map((p) => (
            <Card key={p.id} p={p} now={now} />
          ))}
        </div>
      ) : (
        <p className={styles.intro}>
          {q.isPending ? 'Loading positions' : 'Nothing open. '}
          {!q.isPending && (
            <Link href="/app" className={styles.link}>
              Pick a market
            </Link>
          )}
        </p>
      )}

      <h2 className={`display ${styles.h2}`}>History</h2>
      {closed.length === 0 ? (
        <p className={styles.intro}>Closed positions will be listed here with the reason they closed.</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Position</th>
                <th scope="col">Strike</th>
                <th scope="col">Budget</th>
                <th scope="col">Result</th>
                <th scope="col">Closed</th>
                <th scope="col">Reason</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {closed.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    {displayName(p.coin)}{' '}
                    <span className={styles.kind}>
                      <KindIcon kind={p.kind} />
                      {LABEL[p.kind]}
                    </span>
                  </th>
                  <td>{fmtPx(p.strike)}</td>
                  <td>{fmtUsd(p.budgetUsd, 0)}</td>
                  <td className={p.pnlUsd < 0 ? 'num-down' : 'num-up'}>{fmtUsd(p.pnlUsd)}</td>
                  <td>{p.closedAt ? new Date(p.closedAt).toISOString().slice(0, 16).replace('T', ' ') : ''}</td>
                  <td>{p.closeReason ? REASON[p.closeReason] : ''}</td>
                  <td>
                    <Link href={`/app/ledger?position=${p.id}`}>Ledger</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
