import { useEffect, useRef, useState } from 'react'
import type { SeriesPoint } from './data'
import { cx } from './ui'

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

const niceMax = (v: number) => {
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  return Math.ceil(v / p / 2) * 2 * p
}

/** Two-series line chart. Vehicles: ink line with flat fill. Plate readings: red line. */
export function TrendChart({ data, height = 240, unit, caption }: { data: SeriesPoint[]; height?: number; unit: string; caption: string }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const pad = { l: 40, r: 12, t: 12, b: 28 }
  const iw = width - pad.l - pad.r
  const ih = height - pad.t - pad.b
  const max = niceMax(Math.max(...data.map((d) => d.vehicles)) || 1)
  const x = (i: number) => pad.l + (data.length === 1 ? iw / 2 : (i / (data.length - 1)) * iw)
  const y = (v: number) => pad.t + ih - (v / max) * ih
  const line = (k: 'vehicles' | 'plates') => data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d[k])}`).join(' ')
  const area = `${line('vehicles')} L${x(data.length - 1)},${pad.t + ih} L${x(0)},${pad.t + ih} Z`
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(max * t))
  const every = Math.ceil(data.length / Math.max(2, Math.floor(iw / 64)))

  return (
    <figure ref={ref} className="relative w-full">
      <svg width={width} height={height} role="img" aria-label={caption} className="block overflow-visible"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGElement).getBoundingClientRect()
          const i = Math.round(((e.clientX - r.left - pad.l) / iw) * (data.length - 1))
          setHover(i >= 0 && i < data.length ? i : null)
        }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke="#262626" />
            <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px] tabular-nums">{t}</text>
          </g>
        ))}
        {data.map((d, i) => i % every === 0 && (
          <text key={d.label} x={x(i)} y={height - 8} textAnchor="middle" className="fill-muted text-[11px]">{d.label}</text>
        ))}
        <g className="anim-draw" key={data.map((d) => d.vehicles).join(',')}>
        <path d={area} fill="#f5f5f5" fillOpacity={0.06} />
        <path d={line('vehicles')} fill="none" stroke="#f5f5f5" strokeWidth={1.75} strokeLinejoin="round" />
        <path d={line('plates')} fill="none" stroke="#e5243b" strokeWidth={1.75} strokeDasharray="5 4" strokeLinejoin="round" />
        </g>
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#3a3a3a" />
            <circle cx={x(hover)} cy={y(data[hover].vehicles)} r={3.5} fill="#f5f5f5" />
            <circle cx={x(hover)} cy={y(data[hover].plates)} r={3.5} fill="#e5243b" />
          </g>
        )}
      </svg>
      {hover != null && (
        <div className="pointer-events-none absolute top-2 rounded-[6px] border border-line bg-surface px-2.5 py-2 text-xs shadow-sm"
          style={{ left: Math.min(x(hover) + 10, width - 170) }}>
          <p className="font-medium text-ink">{data[hover].label}</p>
          <p className="mt-1 text-ink"><span className="tabular-nums">{data[hover].vehicles}</span> vehicles</p>
          <p className="text-accent"><span className="tabular-nums">{data[hover].plates}</span> plate readings</p>
        </div>
      )}
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-2"><span className="h-0 w-5 border-t-2 border-ink" aria-hidden />Observed vehicles</span>
        <span className="inline-flex items-center gap-2"><span className="h-0 w-5 border-t-2 border-dashed border-accent" aria-hidden />Plate readings</span>
        <span className="ml-auto">{unit}</span>
      </figcaption>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead><tr><th>Period</th><th>Observed vehicles</th><th>Plate readings</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td>{d.vehicles}</td><td>{d.plates}</td></tr>)}</tbody>
      </table>
    </figure>
  )
}

/** Horizontal bars with labels and values; rows may be marked unavailable. */
export function BarList({ rows, unit, onSelect, selected }: { rows: { key: string; label: React.ReactNode; value: number | null; note?: string }[]; unit: string; onSelect?: (k: string) => void; selected?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value ?? 0))
  return (
    <ul className="space-y-1">
      {rows.map((r, i) => {
        const inner = (
          <>
            <span className="w-32 shrink-0 truncate text-left text-[13px] text-ink">{r.label}</span>
            <span className="relative h-2 flex-1 overflow-hidden rounded-[2px] bg-[#1f1f1f]">
              {r.value != null && <span className={cx('anim-bar absolute inset-y-0 left-0 rounded-[2px] transition-[width] duration-500', selected === r.key ? 'bg-accent' : 'bg-ink/80')} style={{ width: `${(r.value / max) * 100}%`, animationDelay: `${i * 45}ms` }} />}
            </span>
            <span className={cx('w-16 shrink-0 text-right text-[13px] tabular-nums', r.value == null ? 'text-muted' : 'text-ink')}>{r.value ?? (r.note ?? '—')}</span>
          </>
        )
        return (
          <li key={r.key}>
            {onSelect ? (
              <button type="button" onClick={() => onSelect(r.key)} aria-pressed={selected === r.key} className={cx('flex w-full items-center gap-3 rounded-[4px] px-2 py-1.5 hover:bg-subtle', selected === r.key && 'bg-accent-soft')}>{inner}</button>
            ) : <div className="flex items-center gap-3 px-2 py-1.5">{inner}</div>}
          </li>
        )
      })}
      <li className="px-2 pt-1 text-right text-[11px] text-muted">{unit}</li>
    </ul>
  )
}

const mixColours = ['#f5f5f5', '#e5243b', '#8a8a8a', '#ff8a98', '#4a4a4a', '#7a1020']
export function ClassMix({ data }: { data: { k: string; n: number }[] }) {
  const total = data.reduce((a, b) => a + b.n, 0) || 1
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden rounded-[2px]" role="img" aria-label={`Vehicle class share: ${data.map((d) => `${d.k} ${Math.round((d.n / total) * 100)}%`).join(', ')}`}>
        {data.map((d, i) => <span key={d.k} style={{ width: `${(d.n / total) * 100}%`, background: mixColours[i % mixColours.length], animationDelay: `${i * 70}ms` }} className="anim-bar h-full border-r border-surface transition-[width] duration-500 last:border-0" />)}
      </div>
      <table className="mt-4 w-full text-[13px]">
        <thead className="sr-only"><tr><th>Class</th><th>Share</th><th>Vehicles</th></tr></thead>
        <tbody className="divide-y divide-line">
          {data.map((d, i) => (
            <tr key={d.k}>
              <td className="py-1.5"><span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-[2px] border border-white/10" style={{ background: mixColours[i % mixColours.length] }} aria-hidden />{d.k}</span></td>
              <td className="py-1.5 text-right text-muted tabular-nums">{((d.n / total) * 100).toFixed(0)}%</td>
              <td className="w-16 py-1.5 text-right text-ink tabular-nums">{d.n}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
