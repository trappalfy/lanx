import { describe, expect, it } from 'vitest';
import { approveAgentTypedData, approveBuilderFeeTypedData } from '../src';

const A = '0x00000000000000000000000000000000000000aa';
const TEST = 'https://api.hyperliquid-testnet.xyz';

describe('wallet-signed actions', () => {
  it('name the network of the API they go to, in the signature and in the request', () => {
    for (const [url, chain] of [[undefined, 'Mainnet'], [TEST, 'Testnet']] as const) {
      for (const a of [approveAgentTypedData(42161, A, 'lanx', url), approveBuilderFeeTypedData(42161, A, 0.0005, url)]) {
        expect(a.typedData.message.hyperliquidChain).toBe(chain);
        expect(a.action.hyperliquidChain).toBe(chain);
      }
    }
  });
  it('the fee travels as a percent', () => expect(approveBuilderFeeTypedData(1, A, 0.0005).action).toMatchObject({ maxFeeRate: '0.05%', builder: A, signatureChainId: '0x1' }));
  it('zero revokes', () => expect(approveBuilderFeeTypedData(1, A, 0).action.maxFeeRate).toBe('0%'));
});
