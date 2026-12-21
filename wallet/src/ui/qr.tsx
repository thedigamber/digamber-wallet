import QRCode from 'qrcode';
import { useId, useMemo } from 'react';

export function Qr({ text, size = 240, label, logo }: { text: string; size?: number; label: string; logo?: string | null }) {
  const cells = useMemo(() => {
    const q = QRCode.create(text, { errorCorrectionLevel: 'H' });
    return { n: q.modules.size, data: q.modules.data as unknown as ArrayLike<number> };
  }, [text]);
  const { n, data } = cells;
  const clip = `qr-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const finder = (r: number, c: number) => (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8);
  const hole = Math.ceil(n * 0.24) | 1;
  const lo = Math.floor((n - hole) / 2);
  const inHole = (r: number, c: number) => logo !== undefined && r >= lo - 1 && r < lo + hole + 1 && c >= lo - 1 && c < lo + hole + 1;
  const dots: string[] = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!data[r * n + c] || finder(r, c) || inHole(r, c)) continue;
      dots.push(`M${c + 0.5} ${r + 0.08}a0.42 0.42 0 1 1 0 0.84a0.42 0.42 0 1 1 0-0.84z`);
    }
  }
  const eye = (r: number, c: number) => (
    <g key={`e${r}-${c}`}>
      <rect x={c + 0.5} y={r + 0.5} width={6} height={6} rx={1.9} fill="none" stroke="#0a0e17" strokeWidth={1} />
      <rect x={c + 2} y={r + 2} width={3} height={3} rx={0.95} fill="#0a0e17" />
    </g>
  );
  return (
    <svg viewBox={`-1 -1 ${n + 2} ${n + 2}`} width={size} height={size} role="img" aria-label={label} className="block">
      <rect x={-1} y={-1} width={n + 2} height={n + 2} fill="#ffffff" />
      <path d={dots.join('')} fill="#0a0e17" />
      {eye(0, 0)}
      {eye(0, n - 7)}
      {eye(n - 7, 0)}
      {logo !== undefined && (
        <g>
          <circle cx={lo + hole / 2} cy={lo + hole / 2} r={hole / 2 + 0.6} fill="#ffffff" />
          <clipPath id={clip}>
            <circle cx={lo + hole / 2} cy={lo + hole / 2} r={hole / 2 - 0.4} />
          </clipPath>
          {logo ? <image href={logo} x={lo + 0.4} y={lo + 0.4} width={hole - 0.8} height={hole - 0.8} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} /> : null}
        </g>
      )}
    </svg>
  );
}
