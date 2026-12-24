import { useState } from 'react';
import { logoPath, type Asset } from '../chain/assets';
import { isAdded, isHome, netIcon, network } from '../chain/networks';
import { rescuableLogo, rescueLogo } from '../net/logo';

const TONES = ['#3b5bdb', '#0b7285', '#5f3dc4', '#c2255c', '#2b8a3e', '#e8590c', '#1864ab', '#862e9c', '#5c940d', '#a61e4d', '#364fc7', '#087f5b'];

function tone(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return TONES[h % TONES.length];
}

export function Monogram({ text, size }: { text: string; size: number }) {
  const label = (text || '?').replace(/[^A-Za-z0-9$]/g, '').slice(0, text.length > 4 ? 2 : 3).toUpperCase() || '?';
  return (
    <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full font-semibold text-white" style={{ width: size, height: size, background: tone(text), fontSize: Math.round(size * (label.length > 2 ? 0.28 : 0.36)) }}>
      {label}
    </span>
  );
}

export function CompanyMark({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-[13px] bg-raised font-semibold text-ink" style={{ width: size, height: size, fontSize: Math.round(size * 0.44) }}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export function NetBadge({ net, size = 16, className = '' }: { net: string; size?: number; className?: string }) {
  if (isAdded(net)) {
    return (
      <span className={`inline-flex shrink-0 rounded-full ring-2 ring-sheet ${className}`}>
        <Monogram text={network(net)?.name ?? net} size={size} />
      </span>
    );
  }
  return <img src={netIcon(net)} alt="" width={size} height={size} draggable={false} className={`coin-img rounded-full ring-2 ring-sheet ${className}`} />;
}

export function needsBadge(a: Asset): boolean {
  if (a.address) return true;
  const n = network(a.net);
  return Boolean(n && !isHome(n));
}

export function AssetIcon({ asset, size = 42, badge = true, className = '' }: { asset: Asset; size?: number; badge?: boolean; className?: string }) {
  const path = logoPath(asset);
  const [failed, setFailed] = useState<string | null>(null);
  const [rescued, setRescued] = useState<{ from: string; to: string } | null>(null);
  const src = path && rescued && rescued.from === path ? rescued.to : path;
  const showImg = src && failed !== src;
  const onError = () => {
    if (!src) return;
    const r = src === path ? rescuableLogo(src) : null;
    if (!r || !path) {
      setFailed(src);
      return;
    }
    rescueLogo(r.tw, r.address).then((data) => {
      if (data) setRescued({ from: path, to: data });
      else setFailed(src);
    });
  };
  const b = Math.max(14, Math.round(size * 0.4));
  return (
    <span className={`relative inline-flex shrink-0 ${className}`} style={{ width: size, height: size }}>
      {showImg ? (
        <img src={src} alt="" width={size} height={size} draggable={false} loading="lazy" decoding="async" onError={onError} className="coin-img rounded-full bg-raised object-cover" style={{ width: size, height: size }} />
      ) : (
        <Monogram text={asset.symbol} size={size} />
      )}
      {badge && needsBadge(asset) && <NetBadge net={asset.net} size={b} className="absolute -bottom-0.5 -right-1" />}
    </span>
  );
}
