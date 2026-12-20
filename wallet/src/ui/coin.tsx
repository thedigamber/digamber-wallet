import QRCode from 'qrcode';
import { useMemo, useState } from 'react';
import { Token, chainById, iconUrl } from '../chain/chains';

function Letters({ text, size }: { text: string; size: number }) {
  return (
    <span
      className="inline-flex shrink-0 select-none items-center justify-center rounded-full bg-surface-3 font-semibold text-muted"
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.32)) }}
      aria-hidden="true"
    >
      {text.slice(0, 3).toUpperCase()}
    </span>
  );
}

export function CoinIcon({ token, size = 40, badge = true }: { token: Token; size?: number; badge?: boolean }) {
  const [broken, setBroken] = useState(false);
  const src = iconUrl(token.icon);
  const chain = chainById(token.chainId);
  const home = token.address === null && [56, 1, 137, 43114].includes(chain.id);
  const showBadge = badge && !home;
  const b = Math.round(size * 0.44);
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {src && !broken ? (
        <img src={src} width={size} height={size} alt="" className="rounded-full" onError={() => setBroken(true)} draggable={false} />
      ) : (
        <Letters text={token.symbol} size={size} />
      )}
      {showBadge && <img src={chain.icon} width={b} height={b} alt="" className="absolute -bottom-1 -right-1 rounded-full ring-2 ring-bg" draggable={false} />}
    </span>
  );
}

export function ChainIcon({ chainId, size = 22 }: { chainId: number; size?: number }) {
  const c = chainById(chainId);
  return <img src={c.icon} width={size} height={size} alt="" className="shrink-0 rounded-full" draggable={false} />;
}

export function Qr({ text, size = 228, label }: { text: string; size?: number; label: string }) {
  const cells = useMemo(() => {
    const q = QRCode.create(text, { errorCorrectionLevel: 'H' });
    return { n: q.modules.size, data: q.modules.data as unknown as ArrayLike<number> };
  }, [text]);
  const { n, data } = cells;
  const finder = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const hole = Math.ceil(n * 0.22);
  const lo = Math.floor((n - hole) / 2);
  const inHole = (r: number, c: number) => r >= lo && r < lo + hole && c >= lo && c < lo + hole;
  const parts: string[] = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!data[r * n + c] || finder(r, c) || inHole(r, c)) continue;
      parts.push(`M${c} ${r}h1v1h-1z`);
    }
  }
  const eye = (r: number, c: number) => (
    <g key={`e${r}-${c}`}>
      <rect x={c + 0.5} y={r + 0.5} width={6} height={6} fill="none" stroke="#0a0b11" strokeWidth={1} />
      <rect x={c + 2} y={r + 2} width={3} height={3} />
    </g>
  );
  const s = (hole * 0.8) / 100;
  const o = lo + hole / 2 - hole * 0.4;
  return (
    <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} width={size} height={size} role="img" aria-label={label} className="block" shapeRendering="crispEdges">
      <rect x={-2} y={-2} width={n + 4} height={n + 4} fill="#ffffff" />
      <g fill="#0a0b11">
        <path d={parts.join('')} />
        {eye(0, 0)}
        {eye(0, n - 7)}
        {eye(n - 7, 0)}
      </g>
      <g transform={`translate(${o} ${o}) scale(${s})`} shapeRendering="geometricPrecision">
        <path d="M50 5 L89 27.5 V72.5 L50 95 L11 72.5 V27.5 Z" fill="#d9b66a" />
        <path d="M37 30 H50 C63 30 70 38 70 50 C70 62 63 70 50 70 H37 Z" fill="none" stroke="#17130a" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="51" cy="50" r="4.5" fill="#17130a" />
      </g>
    </svg>
  );
}
