import type { Followed, Offer, Ready, SwapAction, SwapAsk, SwapService, SwapState } from '../types';
import { NoOffer } from '../types';
import { code, isEvm, LIFI, onBoth } from '../nets';
import { whole } from '../units';
import { APP, call, commonToken, hashOf, make, query, soon } from './shared';

interface Step {
  id?: string;
  type?: string;
  tool: string;
  toolDetails?: { key?: string; name?: string };
  estimate: { toAmount: string; toAmountMin: string; approvalAddress?: string; executionDuration?: number; gasCosts?: Array<{ amountUSD?: string }>; feeCosts?: Array<{ amount?: string; included?: boolean; token?: { address?: string } }> };
  includedSteps?: Array<{ type?: string; tool?: string; toolDetails?: { key?: string; name?: string } }>;
  transactionRequest?: { to?: string; data?: string; value?: string; gasLimit?: string; customData?: { tronTransaction?: unknown } };
}

interface Route {
  id: string;
  toAmount: string;
  toAmountMin: string;
  gasCostUSD?: string;
  steps: Step[];
}

function body(ask: SwapAsk) {
  return {
    fromChainId: Number(code(LIFI, ask.from.net)),
    toChainId: Number(code(LIFI, ask.to.net)),
    fromTokenAddress: commonToken(ask.from),
    toTokenAddress: commonToken(ask.to),
    fromAmount: ask.amount.toString(),
    fromAddress: ask.sender,
    toAddress: ask.recipient,
    options: { integrator: APP, slippage: ask.slippage / 10_000, order: 'CHEAPEST', allowSwitchChain: false, maxPriceImpact: 0.4 },
  };
}

function actionOf(ask: SwapAsk, step: Step): SwapAction {
  const t = step.transactionRequest;
  if (!t || typeof t.data !== 'string') throw new NoOffer('none');
  const net = ask.from.net;
  if (isEvm(net)) {
    if (!t.to) throw new NoOffer('none');
    return { kind: 'evm', to: t.to, data: t.data, value: whole(t.value ?? '0'), spender: ask.from.address ? step.estimate.approvalAddress ?? t.to : null, gas: t.gasLimit ? whole(t.gasLimit) : null };
  }
  if (net === 'sol') return { kind: 'sol', tx: t.data };
  if (net === 'sui') return { kind: 'sui', tx: t.data };
  if (net === 'tron') return { kind: 'tron', tx: t.customData?.tronTransaction, spender: ask.from.address ? step.estimate.approvalAddress ?? t.to ?? null : null, value: ask.from.address ? 0n : ask.amount };
  if (net === 'btc') return { kind: 'psbt', psbt: t.data, to: String(t.to ?? '') };
  throw new NoOffer('none');
}

function namesOf(step: Step): { tool: string; name: string } {
  const inner = (step.includedSteps ?? []).filter((s) => s.type === 'cross' || s.type === 'swap');
  const main = inner.find((s) => s.type === 'cross') ?? inner[0];
  const d = main?.toolDetails ?? step.toolDetails;
  return { tool: d?.key ?? step.tool, name: d?.name ?? step.tool };
}

function tollOf(ask: SwapAsk, step: Step): bigint {
  const native = commonToken({ ...ask.from, address: null });
  return (step.estimate.feeCosts ?? []).reduce((t, f) => (f.included === false && f.token?.address === native ? t + whole(f.amount) : t), 0n);
}

const NAMES: Record<string, string> = { near: 'NEAR Intents', across: 'Across', stargate: 'Stargate', stargateV2: 'Stargate', relay: 'Relay', relaydepository: 'Relay', layerswap: 'Layerswap', eco: 'Eco', mayan: 'Mayan', chainflip: 'Chainflip', thorswap: 'THORSwap', debridge: 'deBridge' };

export const lifi: SwapService = {
  id: 'lifi',
  name: 'LI.FI',
  site: 'https://li.fi',
  fits: (a) => onBoth(LIFI, a.from, a.to) && commonToken(a.from) !== null && commonToken(a.to) !== null && a.from.net !== 'zec',
  async offers(ask) {
    const r = await call<{ routes?: Route[] }>(ask, 'lifi', '/advanced/routes', { json: body(ask) });
    const seen = new Set<string>();
    const list: Offer[] = [];
    for (const route of r.routes ?? []) {
      if (route.steps.length !== 1) continue;
      const step = route.steps[0];
      const { tool, name } = namesOf(step);
      if (seen.has(tool)) continue;
      seen.add(tool);
      list.push(
        make({
          service: 'lifi',
          name: NAMES[tool] ?? name,
          via: 'LI.FI',
          icon: `lifi/${tool.toLowerCase()}`,
          out: whole(route.toAmount),
          min: whole(route.toAmountMin),
          seconds: step.estimate.executionDuration ?? null,
          gasUsd: Number(route.gasCostUSD ?? NaN) || null,
          toll: tollOf(ask, step),
          route: 'contract',
          prepare: async (): Promise<Ready> => {
            const fresh = await call<Step>(ask, 'lifi', '/advanced/stepTransaction', { json: step, timeout: 30_000 });
            return {
              out: whole(fresh.estimate.toAmount),
              min: whole(fresh.estimate.toAmountMin),
              action: actionOf(ask, fresh),
              track: { service: 'lifi', extra: { tool: fresh.tool } },
              until: soon(50),
            };
          },
        }),
      );
      if (list.length >= 10) break;
    }
    return list;
  },
  async state(f: Followed): Promise<SwapState> {
    const from = code(LIFI, f.from.net);
    const to = code(LIFI, f.to.net);
    const r = await call<{ status?: string; substatus?: string; lifiExplorerLink?: string; receiving?: { txHash?: string; amount?: string } }>(null, 'lifi', `/status${query({ txHash: f.hash, fromChain: from, toChain: to })}`);
    const link = r.lifiExplorerLink ?? null;
    if (r.status === 'DONE') return { phase: r.substatus === 'REFUNDED' ? 'refunded' : 'done', outHash: hashOf(r.receiving?.txHash), received: r.substatus === 'PARTIAL' ? null : r.receiving?.amount ?? null, link };
    if (r.status === 'FAILED') return { phase: 'failed', link };
    return { phase: r.status === 'PENDING' ? 'moving' : 'waiting', link };
  },
};
