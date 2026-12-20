const HEX = 'M50 5 L89 27.5 V72.5 L50 95 L11 72.5 V27.5 Z';
const D = 'M37 30 H50 C63 30 70 38 70 50 C70 62 63 70 50 70 H37 Z';

const TONES = {
  brass: { fill: '#d9b66a', mark: '#17130a' },
  vault: { fill: '#e11d48', mark: '#ffffff' },
  ink: { fill: '#17130a', mark: '#d9b66a' },
};

export function HexMark({ size = 36, tone = 'brass', className = '' }: { size?: number; tone?: keyof typeof TONES; className?: string }) {
  const t = TONES[tone];
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d={HEX} fill={t.fill} />
      <path d={D} fill="none" stroke={t.mark} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="51" cy="50" r="4.5" fill={t.mark} />
    </svg>
  );
}

export function ModeSwitch({ vaultUrl }: { vaultUrl: string }) {
  return (
    <nav aria-label="Switch between Vault and Wallet" className="inline-flex h-9 items-center rounded-full bg-surface-2 p-0.5">
      <a href={vaultUrl} className="inline-flex h-8 items-center rounded-full px-3.5 text-[14px] font-medium text-muted transition-colors hover:text-fg">
        Vault
      </a>
      <span aria-current="page" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-3.5 text-[14px] font-semibold text-fg">
        <span className="h-1.5 w-1.5 rounded-full bg-brass" aria-hidden="true" />
        Wallet
      </span>
    </nav>
  );
}
