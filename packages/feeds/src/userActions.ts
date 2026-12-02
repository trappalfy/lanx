/** Hyperliquid user-signed actions. Only the owner's wallet can sign these; our server never does. */

import { networkOf } from '@lanx/core';
import { HL_API } from './hl';

export interface UserAction {
  action: Record<string, unknown>;
  nonce: number;
  typedData: {
    domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` };
    types: Record<string, { name: string; type: string }[]>;
    primaryType: string;
    message: Record<string, unknown>;
  };
}

function build(chainId: number, primary: string, fields: { name: string; type: string }[], message: Record<string, unknown>, extra: Record<string, unknown>): UserAction {
  const nonce = message.nonce as number;
  return {
    nonce,
    action: { ...extra, signatureChainId: `0x${chainId.toString(16)}`, ...message },
    typedData: {
      domain: { name: 'HyperliquidSignTransaction', version: '1', chainId, verifyingContract: '0x0000000000000000000000000000000000000000' },
      types: { [`HyperliquidTransaction:${primary}`]: fields },
      primaryType: `HyperliquidTransaction:${primary}`,
      message: { ...message, nonce: BigInt(nonce) },
    },
  };
}

export function approveAgentTypedData(chainId: number, agentAddress: `0x${string}`, agentName: string, apiUrl = HL_API): UserAction {
  return build(
    chainId,
    'ApproveAgent',
    [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'agentAddress', type: 'address' },
      { name: 'agentName', type: 'string' },
      { name: 'nonce', type: 'uint64' },
    ],
    { hyperliquidChain: networkOf(apiUrl), agentAddress, agentName, nonce: Date.now() },
    { type: 'approveAgent' },
  );
}

/** Max fee rate travels as a percent string: "0.05%". */
export function approveBuilderFeeTypedData(chainId: number, builder: `0x${string}`, fee: number, apiUrl = HL_API): UserAction {
  return build(
    chainId,
    'ApproveBuilderFee',
    [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'maxFeeRate', type: 'string' },
      { name: 'builder', type: 'address' },
      { name: 'nonce', type: 'uint64' },
    ],
    { hyperliquidChain: networkOf(apiUrl), maxFeeRate: `${(fee * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}%`, builder, nonce: Date.now() },
    { type: 'approveBuilderFee' },
  );
}

export async function sendUserAction(a: UserAction, signature: `0x${string}`, apiUrl = HL_API): Promise<void> {
  const r = `0x${signature.slice(2, 66)}`;
  const s = `0x${signature.slice(66, 130)}`;
  const v = parseInt(signature.slice(130, 132), 16);
  const res = await fetch(`${apiUrl}/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: a.action, nonce: a.nonce, signature: { r, s, v: v < 27 ? v + 27 : v } }),
  });
  const d = (await res.json().catch(() => null)) as { status?: string; response?: unknown } | null;
  if (!res.ok || d?.status !== 'ok') throw new Error(typeof d?.response === 'string' ? d.response : 'Hyperliquid rejected the request.');
}
