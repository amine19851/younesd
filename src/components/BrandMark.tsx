import React, { useId } from 'react';

interface BrandMarkProps {
  className?: string;
}

/**
 * Unified YounesPOS vector brand emblem (shared visual language with Mobile icon.png,
 * Android Adaptive Icon, Windows icon.ico, and PWA favicon.svg).
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ className = 'w-10 h-10' }) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `yp-bg-${uid}`;
  const indigoId = `yp-ind-${uid}`;
  const emeraldId = `yp-em-${uid}`;
  const rimId = `yp-rim-${uid}`;
  const topBId = `yp-bt-${uid}`;
  const botBId = `yp-bb-${uid}`;
  const yId = `yp-y-${uid}`;
  const beamId = `yp-beam-${uid}`;
  const clipId = `yp-clip-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      className={className}
      role="img"
      aria-label="YounesPOS"
    >
      <defs>
        <linearGradient id={bgId} x1="8%" y1="4%" x2="92%" y2="96%">
          <stop offset="0%" stopColor="#0B1120" />
          <stop offset="36%" stopColor="#1E1B4B" />
          <stop offset="72%" stopColor="#3730A3" />
          <stop offset="100%" stopColor="#4F46E5" />
        </linearGradient>
        <radialGradient id={indigoId} cx="24%" cy="18%" r="58%">
          <stop offset="0%" stopColor="#6366F1" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#6366F1" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={emeraldId} cx="80%" cy="80%" r="54%">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rimId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="45%" stopColor="#A5B4FC" stopOpacity="0.10" />
          <stop offset="100%" stopColor="#34D399" stopOpacity="0.24" />
        </linearGradient>
        <linearGradient
          id={topBId}
          gradientUnits="userSpaceOnUse"
          x1="248"
          y1="248"
          x2="776"
          y2="350"
        >
          <stop offset="0%" stopColor="#EEF2FF" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#A5B4FC" stopOpacity="0.90" />
        </linearGradient>
        <linearGradient
          id={botBId}
          gradientUnits="userSpaceOnUse"
          x1="248"
          y1="676"
          x2="776"
          y2="776"
        >
          <stop offset="0%" stopColor="#A5B4FC" stopOpacity="0.90" />
          <stop offset="100%" stopColor="#34D399" stopOpacity="0.98" />
        </linearGradient>
        <linearGradient id={yId} gradientUnits="userSpaceOnUse" x1="358" y1="320" x2="666" y2="720">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="58%" stopColor="#F1F5FF" />
          <stop offset="100%" stopColor="#C7D2FE" />
        </linearGradient>
        <linearGradient
          id={beamId}
          gradientUnits="userSpaceOnUse"
          x1="238"
          y1="554"
          x2="786"
          y2="554"
        >
          <stop offset="0%" stopColor="#059669" stopOpacity="0.88" />
          <stop offset="22%" stopColor="#10B981" />
          <stop offset="50%" stopColor="#6EE7B7" />
          <stop offset="78%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#059669" stopOpacity="0.88" />
        </linearGradient>
        <clipPath id={clipId}>
          <rect x="0" y="0" width="1024" height="1024" rx="228" ry="228" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect x="0" y="0" width="1024" height="1024" fill={`url(#${bgId})`} />
        <rect x="0" y="0" width="1024" height="1024" fill={`url(#${indigoId})`} />
        <rect x="0" y="0" width="1024" height="1024" fill={`url(#${emeraldId})`} />
        <rect
          x="10"
          y="10"
          width="1004"
          height="1004"
          rx="220"
          ry="220"
          fill="none"
          stroke={`url(#${rimId})`}
          strokeWidth="14"
        />
      </g>

      <g transform="translate(-61.44 -61.44) scale(1.12)">
        <g fill="none" strokeWidth="32" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 248 344 L 248 278 Q 248 248 278 248 L 344 248" stroke={`url(#${topBId})`} />
          <path d="M 680 248 L 746 248 Q 776 248 776 278 L 776 344" stroke={`url(#${topBId})`} />
          <path d="M 248 680 L 248 746 Q 248 776 278 776 L 344 776" stroke={`url(#${botBId})`} />
          <path d="M 680 776 L 746 776 Q 776 776 776 746 L 776 680" stroke={`url(#${botBId})`} />
        </g>

        <path
          d="M 358 326 L 512 520 L 666 326 M 512 520 L 512 712"
          fill="none"
          stroke={`url(#${yId})`}
          strokeWidth="82"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <rect x="238" y="540" width="548" height="30" rx="15" fill={`url(#${beamId})`} />
        <rect x="330" y="550" width="364" height="10" rx="5" fill="#FFFFFF" opacity="0.90" />
      </g>
    </svg>
  );
};
