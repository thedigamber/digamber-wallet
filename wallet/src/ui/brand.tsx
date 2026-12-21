const HEX = 'M50 5 L89 27.5 V72.5 L50 95 L11 72.5 V27.5 Z';
const D = 'M37 30 H50 C63 30 70 38 70 50 C70 62 63 70 50 70 H37 Z';

const TONES = {
  gold: { fill: '#dcae52', mark: '#17130a' },
  white: { fill: '#ffffff', mark: '#0a0e17' },
  ink: { fill: '#0a0e17', mark: '#dcae52' },
};

export const VAULT_FALLBACK = 'https://www.digamber.in/';

export function HexMark({ size = 36, tone = 'gold', className = '' }: { size?: number; tone?: keyof typeof TONES; className?: string }) {
  const t = TONES[tone];
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={`shrink-0 ${className}`} aria-hidden="true">
      <path d={HEX} fill={t.fill} />
      <path d={D} fill="none" stroke={t.mark} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="51" cy="50" r="4.5" fill={t.mark} />
    </svg>
  );
}

export function ModeSwitch({ vaultUrl, onSky = true }: { vaultUrl: string; onSky?: boolean }) {
  return (
    <nav aria-label="Switch between Vault and Wallet" className={`inline-flex h-9 items-center rounded-full p-[3px] ${onSky ? 'glass-sky' : 'bg-sunken'}`}>
      <a href={vaultUrl} className={`inline-flex h-[30px] items-center rounded-full px-3.5 text-[14px] font-medium transition-colors ${onSky ? 'text-white/75 hover:text-white' : 'text-ink-3 hover:text-ink'}`}>
        Vault
      </a>
      <span aria-current="page" className={`inline-flex h-[30px] items-center rounded-full px-3.5 text-[14px] font-semibold ${onSky ? 'bg-white text-[#0a0e17]' : 'bg-sheet text-ink shadow-[0_1px_3px_rgb(0_0_0/0.1)]'}`}>
        Wallet
      </span>
    </nav>
  );
}
