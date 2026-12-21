import React from 'react';

export type IconProps = { size?: number; className?: string; strokeWidth?: number };
export type Icon = React.FC<IconProps>;

function make(paths: React.ReactNode): Icon {
  return function SvgIcon({ size = 22, className = '', strokeWidth = 1.8 }: IconProps) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" focusable="false">
        {paths}
      </svg>
    );
  };
}

export const IconReceive = make(<><path d="M12 4v11" /><path d="m7 10.5 5 5 5-5" /><path d="M5 20h14" /></>);
export const IconSend = make(<><path d="M12 20V9" /><path d="m7 13.5 5-5 5 5" /><path d="M5 4h14" /></>);
export const IconMove = make(<><path d="M7 3.5 3.5 7 7 10.5" /><path d="M3.5 7H16" /><path d="m17 13.5 3.5 3.5-3.5 3.5" /><path d="M20.5 17H8" /></>);
export const IconFlip = make(<><path d="M8 4v16" /><path d="m4.5 7.5 3.5-3.5 3.5 3.5" /><path d="M16 20V4" /><path d="m12.5 16.5 3.5 3.5 3.5-3.5" /></>);
export const IconScan = make(<><path d="M4 8.5V6a2 2 0 0 1 2-2h2.5" /><path d="M15.5 4H18a2 2 0 0 1 2 2v2.5" /><path d="M20 15.5V18a2 2 0 0 1-2 2h-2.5" /><path d="M8.5 20H6a2 2 0 0 1-2-2v-2.5" /><path d="M7.5 12h9" /></>);
export const IconCopy = make(<><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></>);
export const IconShare = make(<><path d="M12 3.5v11" /><path d="m7.5 8 4.5-4.5L16.5 8" /><path d="M5 12.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5.5" /></>);
export const IconBack = make(<path d="m14.5 5-7 7 7 7" />);
export const IconChevron = make(<path d="m9.5 5 7 7-7 7" />);
export const IconDown = make(<path d="m6 9.5 6 6 6-6" />);
export const IconClose = make(<><path d="M6 6l12 12" /><path d="M18 6 6 18" /></>);
export const IconKey = make(<><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5" /><path d="m16 7 2.5 2.5" /><path d="m14 9 2 2" /></>);
export const IconWords = make(<><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M7.5 9h4" /><path d="M14 9h2.5" /><path d="M7.5 12.5h2.5" /><path d="M12.5 12.5h4" /><path d="M7.5 16h4" /><path d="M14 16h2.5" /></>);
export const IconCheck = make(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const IconPlus = make(<><path d="M12 5v14" /><path d="M5 12h14" /></>);
export const IconHome = make(<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />);
export const IconClock = make(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const IconGear = make(<><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5" /></>);
export const IconInfo = make(<><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5" /><path d="M12 8h.01" /></>);
export const IconWarn = make(<><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.5" /><path d="M12 17.2h.01" /></>);
export const IconPaste = make(<><rect x="6" y="5" width="12" height="16" rx="2.5" /><path d="M9 5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1" /><path d="M9.5 11h5" /><path d="M9.5 14.5h5" /></>);
export const IconLock = make(<><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>);
export const IconEye = make(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>);
export const IconEyeOff = make(<><path d="M3 3l18 18" /><path d="M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.7 16.7 0 0 1-3 3.8" /><path d="M6.7 6.8C4 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1" /><path d="M9.9 10a2.8 2.8 0 0 0 4 4" /></>);
export const IconTrash = make(<><path d="M4.5 7h15" /><path d="M9.5 7V4.5h5V7" /><path d="M6.5 7l1 12.5h9l1-12.5" /></>);
export const IconLink = make(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>);
export const IconExternal = make(<><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></>);
export const IconRefresh = make(<><path d="M20 11.5A8 8 0 1 0 17.7 17" /><path d="M20 5v6.5h-6.5" /></>);
export const IconGlobe = make(<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17" /><path d="M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z" /></>);
export const IconFingerprint = make(
  <>
    <path d="M6.2 17.5c.9-1.6 1.3-3.4 1.3-5.5a4.5 4.5 0 0 1 9 0c0 1.2-.1 2.4-.3 3.5" />
    <path d="M12 12c0 3.2-.7 6-2.3 8.4" />
    <path d="M4.3 14.5c.2-.8.2-1.6.2-2.5a7.5 7.5 0 0 1 12.9-5.2" />
    <path d="M19.3 9.5c.2.8.2 1.6.2 2.5 0 2.4-.3 4.6-1 6.6" />
    <path d="M15.4 18.2c-.3 1-.7 1.9-1.2 2.8" />
  </>,
);
export const IconSearch = make(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>);
export const IconSliders = make(<><path d="M4 7h9" /><path d="M17 7h3" /><circle cx="15" cy="7" r="2" /><path d="M4 17h3" /><path d="M11 17h9" /><circle cx="9" cy="17" r="2" /></>);
export const IconVault = make(<><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle cx="12" cy="12" r="3.2" /><path d="M12 8.8V7.2M12 16.8v-1.6M8.8 12H7.2M16.8 12h-1.6" /><path d="M7 19.5v1.2M17 19.5v1.2" /></>);
export const IconUpRight = make(<><path d="M7 17 17 7" /><path d="M8.5 7H17v8.5" /></>);
export const IconDownLeft = make(<><path d="M17 7 7 17" /><path d="M15.5 17H7V8.5" /></>);
export const IconSun = make(<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M21.5 12h-2M4.5 12h-2M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4M18.7 18.7l-1.4-1.4M6.7 6.7 5.3 5.3" /></>);
export const IconMoon = make(<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />);
export const IconQr = make(<><rect x="4" y="4" width="6" height="6" rx="1.2" /><rect x="14" y="4" width="6" height="6" rx="1.2" /><rect x="4" y="14" width="6" height="6" rx="1.2" /><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 18.5V20M18.5 14H20" /></>);
export const IconLayers = make(<><path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8z" /><path d="m3.5 12 8.5 4.5 8.5-4.5" /><path d="m3.5 16 8.5 4.5 8.5-4.5" /></>);
export const IconCode = make(<><path d="m8.5 7.5-4.5 4.5 4.5 4.5" /><path d="m15.5 7.5 4.5 4.5-4.5 4.5" /><path d="m13.5 5-3 14" /></>);
export const IconCoins = make(<><ellipse cx="9" cy="7" rx="5.5" ry="2.5" /><path d="M3.5 7v4c0 1.4 2.5 2.5 5.5 2.5" /><path d="M3.5 11v4c0 1.4 2.5 2.5 5.5 2.5" /><ellipse cx="15" cy="13" rx="5.5" ry="2.5" /><path d="M9.5 13v4c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-4" /></>);
export const IconPlay = make(<path d="M8 5.6v12.8c0 .8.9 1.3 1.6.9l10-6.4a1 1 0 0 0 0-1.8l-10-6.4c-.7-.4-1.6.1-1.6.9Z" fill="currentColor" stroke="none" />);
export const IconPause = make(<><rect x="6.5" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" /><rect x="13.9" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none" /></>);
export const IconVolume = make(<><path d="M4 9.5v5h3.5l4.5 4V5.5L7.5 9.5H4Z" /><path d="M15.5 9a4 4 0 0 1 0 6" /><path d="M18 6.5a7.5 7.5 0 0 1 0 11" /></>);
export const IconVolumeOff = make(<><path d="M4 9.5v5h3.5l4.5 4V5.5L7.5 9.5H4Z" /><path d="m16 9.5 5 5" /><path d="m21 9.5-5 5" /></>);
export const IconOrbit = make(<><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><path d="M12 12c0-2.2 1.8-4 4-4s4 1.8 4 4-1.8 6-8 6-9-3.6-9-7 3.1-8 8.5-8" /><circle cx="18.6" cy="4.6" r="1" fill="currentColor" stroke="none" /></>);
