'use client';

import { useState } from 'react';
import { useAccount, useSignTypedData } from 'wagmi';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { approveAgentTypedData, approveBuilderFeeTypedData, loadAgents, loadBuilderApproval, sendUserAction } from '@lanx/feeds';
import { fmtPct, fmtUsd } from '@/lib/format';
import { toast } from '@/lib/client/toasts';
import { api, useHlAccount, useOnboarding, useSession, useSignIn, useSignedIn } from '@/lib/client/trade';

export interface OnboardingStep {
  id: 'signin' | 'agent' | 'fee' | 'usdc';
  label: string;
  hint: string;
}

const STEPS: Record<OnboardingStep['id'], OnboardingStep> = {
  signin: { id: 'signin', label: 'Sign in', hint: 'One signature to prove the wallet is yours. It does not move funds.' },
  agent: { id: 'agent', label: 'Enable trading', hint: 'Approve a Lanx trading key on Hyperliquid. You can revoke it any time.' },
  fee: { id: 'fee', label: 'Approve fee', hint: 'Allow Lanx to charge its fee on each order.' },
  usdc: { id: 'usdc', label: 'Add USDC', hint: 'Deposit USDC to your Hyperliquid account to start.' },
};

const DEPOSIT_URL = 'https://app.hyperliquid.xyz/portfolio';
const DAY = 86_400_000;

/** What stands between a connected wallet and the first trade. Read from Hyperliquid, not from us. */
export function useOnboardingState(paper: boolean) {
  const { address, chainId } = useAccount();
  const { signTypedDataAsync } = useSignTypedData();
  const signedIn = useSignedIn();
  const me = useSession();
  const signIn = useSignIn();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const live = signedIn && !paper;
  const ob = useOnboarding(live);
  const account = useHlAccount('');

  const onHl = useQuery({
    queryKey: ['hl-onboarding', address, ob.data?.builder, ob.data?.agent?.address],
    queryFn: async () => {
      const [agentsOnHl, fee] = await Promise.all([loadAgents(address as string), ob.data?.builder ? loadBuilderApproval(address as string, ob.data.builder) : Promise.resolve(0)]);
      const mine = agentsOnHl.find((a) => a.address === ob.data?.agent?.address?.toLowerCase());
      return { agentOk: !!mine, validUntil: mine?.validUntil ?? null, feeOk: fee >= (ob.data?.fee ?? 1) };
    },
    enabled: live && !!address && !!ob.data,
    refetchInterval: 15_000,
  });

  let next: OnboardingStep | null = null;
  if (address && !signedIn && !me.isPending) next = STEPS.signin;
  else if (live && onHl.data && !onHl.data.agentOk) next = STEPS.agent;
  else if (live && onHl.data && !onHl.data.feeOk) next = { ...STEPS.fee, hint: `Allow Lanx to charge up to ${fmtPct(ob.data?.fee ?? 0, 2, false)} per order.` };
  else if (live && onHl.data && account.data && account.data.freeUsdc < 1) next = { ...STEPS.usdc, hint: `Free now: ${fmtUsd(account.data.freeUsdc)}. ${STEPS.usdc.hint}` };

  /** Asks for a key, waits for the engine to make it, then the wallet approves it. A key that was ever approved is not offered again. */
  const approveKey = async () => {
    const cur = ob.data?.agent;
    const current = cur && (cur.status === 'active' || cur.status === 'expiring') ? cur.address : null;
    await api('/api/onboarding', { method: 'POST' });
    const until = Date.now() + 20_000;
    let agent = (await ob.refetch()).data?.agent;
    while (!agent?.address || agent.address === current) {
      if (Date.now() > until) throw new Error('The engine did not prepare a key in time. Try again.');
      await new Promise((r) => setTimeout(r, 1000));
      agent = (await ob.refetch()).data?.agent;
    }
    const a = approveAgentTypedData(chainId as number, agent.address as `0x${string}`, agent.name ?? 'lanx');
    await sendUserAction(a, await signTypedDataAsync(a.typedData));
    toast('Trading enabled.', 'ok');
  };

  const guard = async (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await f();
      await qc.invalidateQueries({ queryKey: ['hl-onboarding'] });
      await qc.invalidateQueries({ queryKey: ['onboarding'] });
    } catch (e) {
      const msg = (e as Error).message;
      toast(/user rejected|denied/i.test(msg) ? 'Signature declined.' : (msg.split('\n')[0] as string), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const run = () => {
    if (next?.id === 'usdc') {
      window.open(DEPOSIT_URL, '_blank', 'noopener');
      return;
    }
    void guard(async () => {
      if (!next) return;
      if (next.id === 'signin') await signIn();
      else if (next.id === 'agent') await approveKey();
      else {
        const builder = ob.data?.builder;
        if (!builder) throw new Error('The fee address is not set yet.');
        const a = approveBuilderFeeTypedData(chainId as number, builder as `0x${string}`, ob.data?.fee ?? 0);
        await sendUserAction(a, await signTypedDataAsync(a.typedData));
        toast('Fee approved.', 'ok');
      }
    });
  };

  const renew = () => guard(approveKey);

  const validUntil = onHl.data?.validUntil ?? null;
  const daysLeft = validUntil === null ? null : Math.max(0, Math.ceil((validUntil - Date.now()) / DAY));
  return { next, run, renew, busy, daysLeft };
}
