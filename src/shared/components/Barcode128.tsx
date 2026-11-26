import React, { useMemo } from 'react';
import { encodeCode128 } from '../utils/barcode128';

interface Barcode128Props {
  value: string;
  width?: number | string;
  height?: number;
  showText?: boolean;
  className?: string;
  barColor?: string;
  bgColor?: string;
  textClassName?: string;
  preserveAspectRatio?: string;
}

export const Barcode128: React.FC<Barcode128Props> = ({
  value,
  width = '100%',
  height = 36,
  showText = true,
  className = '',
  barColor = '#000000',
  bgColor = 'transparent',
  textClassName = 'text-[10px] font-mono tracking-wider text-slate-900 text-center font-bold mt-0.5',
  preserveAspectRatio = 'xMidYMid meet',
}) => {
  const { totalModules, bars, text } = useMemo(() => encodeCode128(value), [value]);

  return (
    <div className={`flex flex-col items-center justify-center select-none ${className}`}>
      <svg
        viewBox={`-10 0 ${totalModules + 20} ${height}`}
        style={{ width, height: `${height}px`, backgroundColor: bgColor }}
        preserveAspectRatio={preserveAspectRatio}
        className="overflow-visible"
      >
        <rect x={-10} y={0} width={totalModules + 20} height={height} fill="#ffffff" />
        {bars.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x}
            y={0}
            width={bar.width}
            height={height}
            fill={barColor}
            shapeRendering={preserveAspectRatio === 'none' ? undefined : 'crispEdges'}
          />
        ))}
      </svg>
      {showText && <span className={textClassName}>{text}</span>}
    </div>
  );
};

export default Barcode128;
