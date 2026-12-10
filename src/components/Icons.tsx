interface IconProps {
  size?: number;
  className?: string;
}

function svg(path: React.ReactNode, size = 15, className?: string) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {path}
    </svg>
  );
}

export const Icons = {
  play: ({ size, className }: IconProps) => svg(<path d="M8 5.5 19 12 8 18.5z" fill="currentColor" stroke="none" />, size, className),
  pause: ({ size, className }: IconProps) => svg(<><rect x="7" y="5" width="3.4" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="13.6" y="5" width="3.4" height="14" rx="1" fill="currentColor" stroke="none" /></>, size, className),
  stop: ({ size, className }: IconProps) => svg(<rect x="6.5" y="6.5" width="11" height="11" rx="1.6" fill="currentColor" stroke="none" />, size, className),
  back: ({ size, className }: IconProps) => svg(<><path d="M18 5v14l-9-7 9-7z" fill="currentColor" stroke="none" /><path d="M6 5v14" /></>, size, className),
  forward: ({ size, className }: IconProps) => svg(<><path d="M6 5v14l9-7-9-7z" fill="currentColor" stroke="none" /><path d="M18 5v14" /></>, size, className),
  trackPrev: ({ size, className }: IconProps) => svg(<><path d="M5 5v14" /><path d="M20 5v14l-11-7 11-7z" fill="currentColor" stroke="none" /></>, size, className),
  trackNext: ({ size, className }: IconProps) => svg(<><path d="M19 5v14" /><path d="M4 5v14l11-7-11-7z" fill="currentColor" stroke="none" /></>, size, className),
  undo: ({ size, className }: IconProps) => svg(<><path d="M9 14 4 9l5-5" /><path d="M4 9h9a6 6 0 0 1 0 12H8" /></>, size, className),
  redo: ({ size, className }: IconProps) => svg(<><path d="m15 14 5-5-5-5" /><path d="M20 9h-9a6 6 0 0 0 0 12h5" /></>, size, className),
  eye: ({ size, className }: IconProps) => svg(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.6" /></>, size, className),
  eyeOff: ({ size, className }: IconProps) => svg(<><path d="M3 3l18 18" /><path d="M10.5 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-2.5 3" /><path d="M6.3 7.8A17.7 17.7 0 0 0 2.5 12S6 18 12 18c1.3 0 2.4-.3 3.5-.7" /></>, size, className),
  plus: ({ size, className }: IconProps) => svg(<><path d="M12 5v14" /><path d="M5 12h14" /></>, size, className),
  trash: ({ size, className }: IconProps) => svg(<><path d="M4 7h16" /><path d="M9 7V5h6v2" /><path d="M6 7l1 12h10l1-12" /></>, size, className),
  download: ({ size, className }: IconProps) => svg(<><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></>, size, className),
  folder: ({ size, className }: IconProps) => svg(<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.2h8.5A1.5 1.5 0 0 1 21 9.7v8.8A1.5 1.5 0 0 1 19.5 20h-15A1.5 1.5 0 0 1 3 18.5z" />, size, className),
  save: ({ size, className }: IconProps) => svg(<><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4" /><path d="M8 20v-6h8v6" /></>, size, className),
  film: ({ size, className }: IconProps) => svg(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4" /></>, size, className),
  music: ({ size, className }: IconProps) => svg(<><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></>, size, className),
  image: ({ size, className }: IconProps) => svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.6" /><path d="m4 17 5-5 4 4 3-3 4 4" /></>, size, className),
  musicPlus: ({ size, className }: IconProps) => svg(<><path d="M9 18V6l6-2M16 11h6m-3-3v6" /><circle cx="6.5" cy="18" r="2.5" /></>, size, className),
  imagePlus: ({ size, className }: IconProps) => svg(<><path d="M21 12v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9m2 3h7m-3.5-3.5v7M4 17l5-5 4 4 3-3 4 4" /><circle cx="8.5" cy="8.5" r="1" /></>, size, className),
  library: ({ size, className }: IconProps) => svg(<path d="M4 5v14m4-14v14m4-14v14m3-13 5 12M3 19h18" />, size, className),
  ellipsis: ({ size, className }: IconProps) => svg(<><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>, size, className),
  text: ({ size, className }: IconProps) => svg(<><path d="M5 6h14" /><path d="M12 6v13" /><path d="M9 19h6" /></>, size, className),
  layers: ({ size, className }: IconProps) => svg(<><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>, size, className),
  wand: ({ size, className }: IconProps) => svg(<><path d="m5 19 9-9" /><path d="M14 5.5 15.5 4M18 9l1.5-1.5M15 10.5 20 5.5" /><path d="M12 8.5 15.5 12" /></>, size, className),
  up: ({ size, className }: IconProps) => svg(<path d="m6 14 6-6 6 6" />, size, className),
  down: ({ size, className }: IconProps) => svg(<path d="m6 10 6 6 6-6" />, size, className),
  close: ({ size, className }: IconProps) => svg(<><path d="m6 6 12 12" /><path d="m18 6-12 12" /></>, size, className),
  fullscreen: ({ size, className }: IconProps) => svg(<><path d="M4 9V4h5" /><path d="M20 15v5h-5" /><path d="M15 4h5v5" /><path d="M9 20H4v-5" /></>, size, className),
  zoomIn: ({ size, className }: IconProps) => svg(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /><path d="M11 8.5v5M8.5 11h5" /></>, size, className),
  zoomOut: ({ size, className }: IconProps) => svg(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /><path d="M8.5 11h5" /></>, size, className),
  export: ({ size, className }: IconProps) => svg(<><path d="M12 15V4" /><path d="m7 8 5-4 5 4" /><path d="M5 20h14" /></>, size, className),
  grid: ({ size, className }: IconProps) => svg(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 12h16M12 4v16" /></>, size, className),
  sparkle: ({ size, className }: IconProps) => svg(<><path d="M12 4v5M12 15v5M4 12h5M15 12h5" /><path d="m6.5 6.5 2.8 2.8M14.7 14.7l2.8 2.8M17.5 6.5 14.7 9.3M9.3 14.7 6.5 17.5" /></>, size, className),
  check: ({ size, className }: IconProps) => svg(<path d="m5 12.5 4.5 4.5L19 7" />, size, className),
  menu: ({ size, className }: IconProps) => svg(<><path d="M4 7h16M4 12h16M4 17h16" /></>, size, className),
  lock: ({ size, className }: IconProps) => svg(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>, size, className),
  volume: ({ size, className }: IconProps) => svg(<><path d="M4 10v4h3l4 3.5v-11L7 10z" /><path d="M15 9a4 4 0 0 1 0 6" /></>, size, className),
  sun: ({ size, className }: IconProps) => svg(<><circle cx="12" cy="12" r="4.1" /><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4 17 7M7 17l-1.6 1.6" /></>, size, className),
  moon: ({ size, className }: IconProps) => svg(<path d="M20 14.4A8.2 8.2 0 0 1 9.6 4a8.4 8.4 0 1 0 10.4 10.4z" />, size, className),
  chevronDown: ({ size, className }: IconProps) => svg(<path d="m6 9.5 6 6 6-6" />, size, className),
  chevronUp: ({ size, className }: IconProps) => svg(<path d="m6 14.5 6-6 6 6" />, size, className),
  spark: ({ size, className }: IconProps) => svg(<><path d="M12 3.5 13.9 9 19.5 11 13.9 13 12 18.5 10.1 13 4.5 11 10.1 9z" fill="currentColor" stroke="none" /></>, size, className),
};

export type IconName = keyof typeof Icons;
