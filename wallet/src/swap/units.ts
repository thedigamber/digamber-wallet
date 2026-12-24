import { toDecimal } from '../chain/format';
import type { Asset } from '../chain/assets';

export function plain(raw: bigint, decimals: number): string {
  const t = toDecimal(raw, decimals);
  return t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t;
}

export function human(asset: Pick<Asset, 'decimals'>, raw: bigint): string {
  return plain(raw, asset.decimals);
}

export function fromHuman(value: string | number | null | undefined, decimals: number): bigint {
  if (value === null || value === undefined) return 0n;
  let t = String(value).trim();
  if (/e/i.test(t)) {
    const n = Number(t);
    if (!Number.isFinite(n)) return 0n;
    t = n.toFixed(Math.min(20, decimals));
  }
  const m = /^(\d+)(?:\.(\d*))?$/.exec(t);
  if (!m) return 0n;
  const frac = (m[2] ?? '').slice(0, decimals).padEnd(decimals, '0');
  return BigInt(m[1] + frac);
}

export function whole(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? BigInt(Math.floor(value)) : 0n;
  const t = String(value ?? '').trim();
  if (/^0x[0-9a-f]+$/i.test(t)) return BigInt(t);
  const m = /^(\d+)(?:\.\d+)?$/.exec(t);
  return m ? BigInt(m[1]) : 0n;
}

export function rescale(raw: bigint, from: number, to: number): bigint {
  if (to >= from) return raw * 10n ** BigInt(to - from);
  return raw / 10n ** BigInt(from - to);
}

export function lessSlip(raw: bigint, bps: number): bigint {
  return (raw * BigInt(10_000 - bps)) / 10_000n;
}

export function usdOf(raw: bigint, decimals: number, price: number | null): number | null {
  if (price === null) return null;
  return Number(plain(raw, decimals)) * price;
}
