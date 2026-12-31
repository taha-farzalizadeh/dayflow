import { useId } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  ReferenceLine,
} from 'recharts';

type Sample = { label: string; value: number; other?: number };
export function FinanceChart({
  points,
  money,
  mode,
  labels,
  inspect,
  rtl,
}: {
  points: Sample[];
  money: (n: number) => string;
  mode: 'daily' | 'trend' | 'compare';
  labels: string[];
  inspect?: (i: number) => void;
  rtl: boolean;
}) {
  const id = useId().replace(/:/g, '');
  const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const accent = 'var(--primary)';
  const compare = mode === 'compare';
  const marks = Array.from(new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])).map(
    (i) => points[i]!.label,
  );
  return (
    <div className="flow-chart" dir="ltr">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart
          data={points}
          margin={{ left: 7, right: 7, top: 14, bottom: 0 }}
          onClick={(s) => {
            if (mode==='trend' && s.activeTooltipIndex != null) inspect?.(Number(s.activeTooltipIndex));
          }}
        >
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accent} stopOpacity={0.36} />
              <stop offset="100%" stopColor={accent} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
          <XAxis
            dataKey="label"
            reversed={rtl}
            axisLine={false}
            tickLine={false}
            tickMargin={9}
            ticks={marks}
            interval="preserveStartEnd"
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
          />
          <ReferenceLine y={0} stroke="var(--border)" />
          <Tooltip
            isAnimationActive={false}
            cursor={
              mode === 'trend'
                ? { stroke: accent, strokeDasharray: '3 4' }
                : { fill: 'var(--wash)', radius: 5 }
            }
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as Sample | undefined;
              return active && p ? (
                <div className="point-tip" dir={rtl ? 'rtl' : 'ltr'}>
                  <small>{p.label}</small>
                  {[p.value, p.other].map((v, i) =>
                    v === undefined ? null : (
                      <div key={i}>
                        <span>{labels[i]}</span>
                        <bdi>{money(v)}</bdi>
                      </div>
                    ),
                  )}
                </div>
              ) : null;
            }}
          />
          {mode === 'trend' ? (
            <Area
              type="linear"
              dataKey="value"
              stroke={accent}
              strokeWidth={2.5}
              fill={'url(#' + id + ')'}
              dot={{ r: 3, fill: 'var(--card)', strokeWidth: 2 }}
              activeDot={{ r: 5 }}
              isAnimationActive={motion}
              animationDuration={480}
            />
          ) : (
            <Bar
              onClick={(_,index)=>inspect?.(index)}
              dataKey="value"
              radius={[5, 5, 1, 1]}
              maxBarSize={34}
              fill={compare ? '#71d6bb' : accent}
              activeBar={{ fill: '#83dace' }}
              isAnimationActive={motion}
              animationDuration={420}
            />
          )}
          {compare && (
            <Bar
              onClick={(_,index)=>inspect?.(index)}
              dataKey="other"
              radius={[5, 5, 1, 1]}
              maxBarSize={34}
              fill="#f39d89"
              isAnimationActive={motion}
              animationDuration={420}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
