import React from "react";

interface SparklineProps {
  data: number[];
  min?: number;
  max?: number;
  color?: string;
  height?: number;
  width?: number;
}

export const Sparkline: React.FC<SparklineProps> = ({
  data,
  min,
  max,
  color = "#10B981",
  height = 32,
  width = 120,
}) => {
  if (data.length < 2) {
    return <div style={{ width, height }} className="bg-[#17171C] border border-[#222227]" />;
  }

  const effectiveMin = min ?? Math.min(...data);
  const effectiveMax = max ?? Math.max(...data);
  const range = effectiveMax - effectiveMin || 1;

  const points = data
    .map((val, idx) => {
      const x = (idx / (data.length - 1)) * width;
      const normalizedY = 1 - (val - effectiveMin) / range;
      const y = Math.max(2, Math.min(height - 2, normalizedY * (height - 4) + 2));
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const lastVal = data[data.length - 1];
  const lastX = width;
  const lastY = Math.max(2, Math.min(height - 2, (1 - (lastVal - effectiveMin) / range) * (height - 4) + 2));

  return (
    <div className="relative inline-block overflow-hidden" style={{ width, height }}>
      <svg
        width={width}
        height={height}
        className="block"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
      >
        {/* Subtle grid reference line at 50% */}
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="#222227"
          strokeWidth={1}
          strokeDasharray="2 2"
        />
        {/* Solid Polyline (Zero Gradients) */}
        <polyline
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          strokeLinecap="square"
          strokeLinejoin="miter"
          points={points}
        />
        {/* Current Value Dot */}
        <circle cx={lastX} cy={lastY} r={2} fill={color} />
      </svg>
    </div>
  );
};

