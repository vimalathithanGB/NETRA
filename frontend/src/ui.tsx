import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import {
  Radio, Film, FlaskConical, WifiOff, CircleDashed, CircleAlert, CircleCheck, CircleX, Info, Search, X, ChevronDown, TriangleAlert, RotateCcw, Server,
} from 'lucide-react'
import type { CamStatus, Confidence, ReviewStatus } from './data'
import { formatConfidence } from './data'
import { MapLibreTrackingMap } from './components/gis/MapLibreTrackingMap'
import type { GisCamera, GisVehicleDetection, GisVehicleTrajectory } from './api/types'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/* ── Buttons ─────────────────────────────────────────────────────────────── */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'
const variants: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:bg-accent-hover active:bg-[#8f0b21] border border-accent',
  secondary: 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-subtle',
  ghost: 'border border-transparent text-ink hover:bg-accent-soft/60',
  danger: 'border border-[#5a1a22] bg-surface text-err hover:bg-err-soft',
  link: 'border border-transparent px-0! text-accent hover:underline underline-offset-4',
}
export function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-[6px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 [&>svg]:size-4 [&>svg]:shrink-0',
        size === 'sm' ? 'h-8 px-3 text-[13px]' : size === 'lg' ? 'h-11 px-5 text-sm' : 'h-9 px-3.5 text-sm',
        variants[variant], className,
      )}
      {...p}
    />
  )
}
export function IconButton({ label, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label}
      className={cx('inline-flex size-8 shrink-0 items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-accent-soft/70 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 [&>svg]:size-4', className)} {...p}>
      {children}
    </button>
  )
}

/* ── Status (icon + label, never colour alone) ───────────────────────────── */
type Tone = 'ok' | 'warn' | 'err' | 'neutral' | 'accent'
const toneText: Record<Tone, string> = { ok: 'text-ok', warn: 'text-warn', err: 'text-err', neutral: 'text-muted', accent: 'text-accent' }
export function Status({ tone, icon, children, className }: { tone: Tone; icon: ReactNode; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap [&>svg]:size-3.5 [&>svg]:shrink-0', toneText[tone], className)}>{icon}{children}</span>
}
export const camMeta: Record<CamStatus, { label: string; tone: Tone; icon: ReactNode; note: string }> = {
  live: { label: 'Live', tone: 'ok', icon: <Radio aria-hidden />, note: 'Live stream' },
  recorded: { label: 'Recorded', tone: 'neutral', icon: <Film aria-hidden />, note: 'Recorded footage, not live' },
  simulated: { label: 'Simulated', tone: 'neutral', icon: <FlaskConical aria-hidden />, note: 'Simulated test feed, not live' },
  configured: { label: 'No live feed', tone: 'neutral', icon: <Server aria-hidden />, note: 'Configured in DB; no live stream or recorded job attached' },
  offline: { label: 'Offline', tone: 'err', icon: <WifiOff aria-hidden />, note: 'No signal' },
}
export const CamStatusLabel = ({ status }: { status: CamStatus }) => <Status tone={camMeta[status].tone} icon={camMeta[status].icon}>{camMeta[status].label}</Status>

export const reviewMeta: Record<ReviewStatus, { label: string; tone: Tone; icon: ReactNode; help: string }> = {
  tentative: { label: 'Tentative', tone: 'neutral', icon: <CircleDashed aria-hidden />, help: 'Automatic reading. No operator has reviewed it.' },
  review: { label: 'Needs review', tone: 'warn', icon: <CircleAlert aria-hidden />, help: 'Flagged for an operator to check against the crop.' },
  confirmed: { label: 'Confirmed', tone: 'ok', icon: <CircleCheck aria-hidden />, help: 'An operator confirmed the text against the crop. This is not a registry check.' },
}
export const ReviewLabel = ({ status }: { status: ReviewStatus }) => <Status tone={reviewMeta[status].tone} icon={reviewMeta[status].icon}>{reviewMeta[status].label}</Status>

export function ConfidenceValue({ c, className }: { c: Confidence; className?: string }) {
  const f = formatConfidence(c)
  return (
    <span className={cx('inline-flex items-center gap-1.5 font-mono text-[13px] tabular-nums', c.value == null ? 'text-muted' : 'text-ink', className)}>
      {f.text}
      {f.flagged && (
        <span className="inline-flex text-warn" title="Raw value. Scale not documented for this source; verify before formatting as a percentage." aria-label="Scale unverified">
          <TriangleAlert className="size-3.5" aria-hidden />
        </span>
      )}
    </span>
  )
}

/* ── Type helpers ────────────────────────────────────────────────────────── */
export const Mono = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cx('font-mono text-[13px] tracking-tight', className)}>{children}</span>
export const Eyebrow = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cx('text-xs font-medium text-muted', className)}>{children}</p>
export const DemoNote = ({ className }: { className?: string }) => (
  <span className={cx('inline-flex items-center gap-1.5 text-xs text-muted', className)}><span className="size-1.5 rounded-full border border-muted" aria-hidden />Demonstration data</span>
)

/* ── Layout ──────────────────────────────────────────────────────────────── */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-2 lg:px-6', className)}>{children}</div>
}
export const Divider = ({ vertical, className }: { vertical?: boolean; className?: string }) => (
  <span aria-hidden className={cx(vertical ? 'w-px self-stretch bg-line' : 'h-px w-full bg-line', className)} />
)
export function SectionHead({ title, meta, action }: { title: string; meta?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {meta && <p className="mt-0.5 text-xs text-muted">{meta}</p>}
      </div>
      {action}
    </div>
  )
}

/* ── Form controls ───────────────────────────────────────────────────────── */
export function SearchInput({ value, onChange, placeholder, label, className, onSubmit, mono, size = 'md', inputRef }: {
  value: string; onChange: (v: string) => void; placeholder: string; label: string; className?: string; onSubmit?: () => void; mono?: boolean; size?: 'md' | 'lg'; inputRef?: React.Ref<HTMLInputElement>
}) {
  return (
    <div className={cx('relative', className)}>
      <Search className={cx('pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted', size === 'lg' ? 'left-4 size-5' : 'left-3 size-4')} aria-hidden />
      <input ref={inputRef} type="search" aria-label={label} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onSubmit?.()}
        className={cx(
          'w-full rounded-[6px] border border-line bg-surface text-ink placeholder:text-[#8a8a8a] hover:border-line-strong focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden',
          size === 'lg' ? 'h-12 pr-10 pl-12 text-base' : 'h-9 pr-8 pl-9 text-sm', mono && value && 'font-mono tracking-tight',
        )} />
      {value && (
        <button type="button" aria-label="Clear" onClick={() => onChange('')} className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ink"><X className="size-4" /></button>
      )}
    </div>
  )
}
export function Select({ value, onChange, options, label, className, showLabel }: { value: string; onChange: (v: string) => void; options: { value: string; label: string; disabled?: boolean }[]; label: string; className?: string; showLabel?: boolean }) {
  return (
    <label className={cx('block', className)}>
      <span className={showLabel ? 'mb-1.5 block text-xs font-medium text-muted' : 'sr-only'}>{label}</span>
      <span className="relative block">
        <select value={value} onChange={(e) => onChange(e.target.value)}
          className="h-9 w-full appearance-none truncate rounded-[6px] border border-line bg-surface pr-8 pl-3 text-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none">
          {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
      </span>
    </label>
  )
}
export function Segmented<T extends string>({ value, onChange, options, label, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; title?: string }[]; label: string; size?: 'sm' | 'md' }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex shrink-0 items-stretch rounded-[6px] border border-line bg-surface p-0.5', size === 'sm' ? 'h-8' : 'h-9')}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title} onClick={() => onChange(o.value)}
          className={cx('inline-flex items-center gap-1.5 rounded-[4px] px-2.5 text-[13px] whitespace-nowrap transition-colors duration-200 [&>svg]:size-4',
            value === o.value ? 'bg-ink font-medium text-canvas' : 'text-muted hover:text-ink')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
export function Tabs<T extends string>({ value, onChange, tabs, label, className }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; count?: number }[]; label: string; className?: string }) {
  return (
    <div role="tablist" aria-label={label} className={cx('flex items-stretch gap-5', className)}>
      {tabs.map((t) => (
        <button key={t.value} role="tab" type="button" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={cx('relative inline-flex h-11 items-center gap-1.5 text-sm whitespace-nowrap transition-colors',
            value === t.value ? 'nav-active font-medium text-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-accent' : 'text-muted hover:text-ink')}>
          {t.label}
          {t.count != null && <span className="font-mono text-xs text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="inline-flex shrink-0 items-center gap-2 text-[13px] text-ink">
      <span className={cx('relative h-[18px] w-8 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-strong')}>
        <span className={cx('absolute top-[2px] left-0 size-[14px] rounded-full bg-white transition-transform duration-200 ease-out', checked ? 'translate-x-[16px]' : 'translate-x-[2px]')} />
      </span>
      {label}
    </button>
  )
}
export function Progress({ value, label, tone = 'accent' }: { value: number | null; label: string; tone?: 'accent' | 'err' | 'ok' }) {
  const bar = tone === 'err' ? 'bg-err' : tone === 'ok' ? 'bg-ok' : 'bg-accent'
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined} aria-valuetext={value == null ? 'In progress, duration unknown' : undefined}
      className="relative h-1 w-full overflow-hidden rounded-full bg-[#262626]">
      {value == null ? <div className={cx('progress-indeterminate absolute inset-y-0 w-1/3 rounded-full', bar)} /> : <div className={cx('h-full rounded-full transition-[width] duration-300', bar)} style={{ width: `${value}%` }} />}
    </div>
  )
}

/* ── States ──────────────────────────────────────────────────────────────── */
export const Skeleton = ({ className }: { className?: string }) => <div className={cx('skeleton', className)} aria-hidden />
export function StateMessage({ kind, title, body, action, compact, className }: { kind: 'empty' | 'error' | 'offline' | 'info' | 'unavailable'; title: string; body?: ReactNode; action?: ReactNode; compact?: boolean; className?: string }) {
  const icon = {
    empty: <CircleDashed className="size-5 text-muted" />, info: <Info className="size-5 text-muted" />, unavailable: <CircleDashed className="size-5 text-muted" />,
    error: <CircleX className="size-5 text-err" />, offline: <WifiOff className="size-5 text-err" />,
  }[kind]
  return (
    <div role={kind === 'error' ? 'alert' : undefined} className={cx('anim-fade flex flex-col items-center justify-center text-center', compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-16', className)}>
      {icon}
      <div>
        <p className="text-sm font-semibold text-ink">{title}</p>
        {body && <p className="mx-auto mt-1 max-w-sm text-[13px] leading-relaxed text-muted">{body}</p>}
      </div>
      {action}
    </div>
  )
}
export const RetryButton = ({ onClick, label = 'Retry' }: { onClick: () => void; label?: string }) => <Button size="sm" onClick={onClick}><RotateCcw aria-hidden />{label}</Button>

/* ── Menus & drawers ─────────────────────────────────────────────────────── */
export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [open, close])
  return ref
}
export function usePopover() {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismiss<HTMLDivElement>(open, close)
  return { open, setOpen, close, ref }
}
export function MenuItem({ icon, children, onClick, disabled, selected, hint }: { icon?: ReactNode; children: ReactNode; onClick?: () => void; disabled?: boolean; selected?: boolean; hint?: string }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick}
      className={cx('flex w-full items-center gap-2.5 rounded-[4px] px-2.5 py-2 text-left text-sm text-ink hover:bg-accent-soft/70 disabled:cursor-not-allowed disabled:text-[#9a9a9a] disabled:hover:bg-transparent',
        selected && 'font-medium text-accent')}>
      {icon && <span className="flex size-4 text-muted [&>svg]:size-4">{icon}</span>}
      <span className="flex-1">{children}</span>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </button>
  )
}
export const MenuPanel = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div role="menu" className={cx('anim-pop absolute z-50 rounded-[8px] border border-line bg-surface p-1 shadow-[0_8px_24px_-12px_rgba(28,25,23,0.25)]', className)}>{children}</div>
)

/** Side drawer: inline column at `inlineFrom` breakpoint, overlay below it. */
export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'w-[380px]', label }: {
  open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; width?: string; label: string
}) {
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  return (
    <>
      <div className="anim-fade fixed inset-0 z-40 bg-black/60 xl:hidden" onClick={onClose} aria-hidden />
      <aside aria-label={label} className={cx('anim-drawer fixed inset-y-0 right-0 z-50 flex max-w-full flex-col border-l border-line bg-surface xl:static xl:z-auto xl:shrink-0', width)}>
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0"><h2 className="text-sm font-semibold text-ink">{title}</h2>{subtitle && <div className="mt-0.5 text-xs text-muted">{subtitle}</div>}</div>
          <IconButton label="Close panel" onClick={onClose}><X /></IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">{children}</div>
        {footer && <div className="border-t border-line p-3">{footer}</div>}
      </aside>
    </>
  )
}

/* ── Evidence stand-ins ──────────────────────────────────────────────────── */
export function PlateCrop({ text, size = 'md' }: { text: string; size?: 'sm' | 'md' | 'lg' }) {
  const s = { sm: 'h-6 min-w-[4.5rem] px-1.5 text-[11px]', md: 'h-8 min-w-24 px-2.5 text-[13px]', lg: 'h-14 min-w-52 px-5 text-[22px]' }[size]
  return <span aria-hidden className={cx('inline-flex items-center justify-center rounded-[3px] border border-[#111111]/70 bg-[#ffffff] text-[#111111]! font-mono font-semibold tracking-[0.08em] text-ink', s)}>{text}</span>
}

/* ── Map slot: adapter around the EXISTING MapLibreTrackingMap component ──
 * Coordinate order contract:
 * - `center` and `autoFitCoords` accept [latitude, longitude] (matching existing MapLibreTrackingMap props).
 * - MapLibreTrackingMap converts them explicitly to [longitude, latitude] for MapLibre GL JS.
 * - No React `key` is applied so the MapLibre instance stays persistent within each mounted workspace.
 */
export interface MapSlotProps {
  className?: string
  overlay?: ReactNode
  layerNote?: string
  cameras?: GisCamera[]
  trajectory?: GisVehicleTrajectory | null
  selectedCameraId?: string | null
  onSelectCamera?: (camera: GisCamera | null) => void
  selectedDetection?: GisVehicleDetection | null
  onSelectDetection?: (detection: GisVehicleDetection) => void
  /** [latitude, longitude] default centre (Coimbatore arterial grid). */
  center?: [number, number]
  zoom?: number
  /** [latitude, longitude][] bounds to fit. */
  autoFitCoords?: [number, number][]
  onMapClick?: (coords: { lat: number; lng: number }) => void
}

const DEFAULT_COIMBATORE_CENTER: [number, number] = [11.022, 76.965]

export function MapSlot({
  className,
  overlay,
  layerNote,
  cameras = [],
  trajectory = null,
  selectedCameraId = null,
  onSelectCamera,
  selectedDetection = null,
  onSelectDetection,
  center = DEFAULT_COIMBATORE_CENTER,
  zoom = 13.0,
  autoFitCoords,
  onMapClick,
}: MapSlotProps) {
  const selectedCamera = selectedCameraId
    ? cameras.find((c) => c.id === selectedCameraId) ?? null
    : null

  return (
    <div className={cx('relative flex min-h-0 flex-col overflow-hidden bg-[#141414]', className)} data-integration="existing-maplibre-map">
      <MapLibreTrackingMap
        cameras={cameras}
        trajectory={trajectory}
        selectedCamera={selectedCamera}
        onSelectCamera={onSelectCamera}
        selectedDetection={selectedDetection}
        onSelectDetection={onSelectDetection}
        showPredictedRoutes={false}
        center={center}
        zoom={zoom}
        autoFitCoords={autoFitCoords}
        height="100%"
        style={{ flex: '1 1 0%', minHeight: 0 }}
        onMapClick={onMapClick}
      />
      {layerNote && (
        <div className="pointer-events-none absolute top-3 left-3 z-20 max-w-[min(24rem,calc(100%-6rem))]">
          <span className="inline-block rounded-[4px] border border-white/15 bg-surface/95 px-2 py-1 text-xs text-ink shadow-sm">
            {layerNote}
          </span>
        </div>
      )}
      {overlay}
    </div>
  )
}

/* ── Count-up number (instant with reduced motion) ──────────────────────── */
export function CountUp({ value, duration = 700, format = (n: number) => n.toLocaleString('en-IN') }: { value: number; duration?: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(value)
  const from = useRef(0)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setShown(value); from.current = value; return }
    const start = performance.now(), a = from.current
    let raf = 0
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration)
      const v = Math.round(a + (value - a) * (1 - Math.pow(1 - p, 3)))
      setShown(v)
      if (p < 1) raf = requestAnimationFrame(tick); else from.current = value
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); from.current = value }
  }, [value, duration])
  return <span aria-label={format(value)}><span aria-hidden>{format(shown)}</span></span>
}
