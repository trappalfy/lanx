'use client';

import { useCallback } from 'react';
import { useAccount, useSignMessage, useSignTypedData } from 'wagmi';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createSiweMessage } from 'viem/siwe';
import { intentTypedData, type IntentAction, type Kind, type LanxIntent } from '@lanx/core';
import { loadAccount, type HlAccount } from '@lanx/feeds';
import type { IntentView, OnboardingView, PositionView } from '@/lib/types';
import { dismiss, toast } from './toasts';

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
  return d;
}
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function useSession() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<{ address: string | null }>('/api/auth/me').then((d) => d.address), staleTime: 60_000 });
}

/** True only when the signed-in address is the connected one. */
export function useSignedIn(): boolean {
  const { address } = useAccount();
  const me = useSession();
  return !!address && me.data === address.toLowerCase();
}

export function useSignIn() {
  const { address, chainId } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const qc = useQueryClient();
  return useCallback(async () => {
    if (!address || !chainId) throw new Error('Connect a wallet first.');
    const { nonce } = await api<{ nonce: string }>('/api/auth/nonce');
    const message = createSiweMessage({
      address,
      chainId,
      domain: window.location.host,
      nonce,
      uri: window.location.origin,
      version: '1',
      statement: `Sign in to Lanx. This does not move funds. I accept the Lanx Terms of use at ${window.location.origin}/terms.`,
      expirationTime: new Date(Date.now() + 10 * 60_000),
    });
    const signature = await signMessageAsync({ message });
    const { address: me } = await api<{ address: string }>('/api/auth/verify', post({ message, signature }));
    qc.setQueryData(['me'], me);
    await qc.invalidateQueries({ queryKey: ['positions'] });
    return me;
  }, [address, chainId, signMessageAsync, qc]);
}

export function useHlAccount(dex: string) {
  const { address } = useAccount();
  return useQuery<HlAccount>({
    queryKey: ['hl-account', address, dex],
    queryFn: () => loadAccount(address as string, dex),
    enabled: !!address,
    refetchInterval: 20_000,
  });
}

export function useOnboarding(enabled: boolean) {
  return useQuery({
    queryKey: ['onboarding'],
    queryFn: () => api<OnboardingView>('/api/onboarding'),
    enabled,
    refetchInterval: 10_000,
  });
}

export function usePositions() {
  const ok = useSignedIn();
  return useQuery({
    queryKey: ['positions'],
    queryFn: () => api<{ positions: PositionView[] }>('/api/positions').then((d) => d.positions),
    enabled: ok,
    refetchInterval: 5_000,
  });
}

export interface IntentInput {
  action: IntentAction;
  coin: string;
  dex: string;
  kind: Kind;
  strike: string;
  expiry: number;
  budget: string;
  maxSizeX: string;
}

const DONE: Record<IntentAction, string> = { open: 'Position opened.', close: 'Position closed.', resync: 'Position resynced.' };
const PENDING: Record<IntentAction, string> = { open: 'Opening…', close: 'Closing…', resync: 'Resyncing…' };

async function waitIntent(id: string): Promise<IntentView> {
  const until = Date.now() + 45_000;
  for (;;) {
    const v = await api<IntentView>(`/api/intents/${id}`);
    if (v.status !== 'new') return v;
    if (Date.now() > until) throw new Error('The engine has not answered yet. Check Positions in a minute.');
    await new Promise((r) => setTimeout(r, 900));
  }
}

/** Sign in if needed, sign the intent, send it and wait for the engine. */
export function useIntent() {
  const { chainId } = useAccount();
  const { signTypedDataAsync } = useSignTypedData();
  const signIn = useSignIn();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: IntentInput) => {
      if (!signedIn) await signIn();
      if (!chainId) throw new Error('Connect a wallet first.');
      const now = Math.floor(Date.now() / 1000);
      const intent: LanxIntent = {
        ...input,
        nonce: `${Date.now()}${Math.floor(Math.random() * 1e9).toString().padStart(9, '0')}`,
        deadline: now + 55,
      };
      const signature = await signTypedDataAsync(intentTypedData(intent, chainId));
      const t = toast(PENDING[input.action], 'info', 0);
      try {
        const { id } = await api<{ id: string }>('/api/intents', post({ intent, chainId, signature }));
        const v = await waitIntent(id);
        if (v.status === 'rejected') throw new Error(v.error ?? 'Rejected.');
        toast(DONE[input.action], 'ok');
      } finally {
        dismiss(t);
        void qc.invalidateQueries({ queryKey: ['positions'] });
      }
    },
    onError: (e) => {
      const msg = (e as Error).message;
      toast(/user rejected|denied/i.test(msg) ? 'Signature declined.' : msg.split('\n')[0] as string, 'bad');
    },
  });
}

export const decimal = (x: number, d = 8) => {
  const s = x.toFixed(d);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};
