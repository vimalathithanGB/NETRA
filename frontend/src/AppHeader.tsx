import { Check, ChevronDown, MapPin, Menu, PlayCircle, BookOpen, ALargeSmall, Layers, RefreshCw, X, WifiOff } from 'lucide-react'
import type { PreviewState, Route } from './data'
import { cx, MenuItem, MenuPanel, usePopover } from './ui'

export const NAV: { route: Route; label: string }[] = [
  { route: 'overview', label: 'Overview' },
  { route: 'monitor', label: 'Monitor' },
  { route: 'investigate', label: 'Investigate' },
  { route: 'analytics', label: 'Analytics' },
  { route: 'lab', label: 'Video Lab' },
]

const STATES: { value: PreviewState; label: string }[] = [
  { value: 'populated', label: 'Populated' },
  { value: 'loading', label: 'Loading' },
  { value: 'empty', label: 'Empty' },
  { value: 'error', label: 'Error' },
  { value: 'offline', label: 'Data source offline' },
]

export const Wordmark = () => (
  <span className="font-serif text-[19px] leading-none font-medium tracking-[0.16em] text-ink">NETRA</span>
)

export default function AppHeader({
  route,
  onNavigate,
  demoMode,
  backendHealth,
  preview,
  setPreview,
  updatedAt,
  onRefresh,
  refreshing,
  largeText,
  setLargeText,
  onReplayIntro,
  canReplay,
}: {
  route: Route
  onNavigate: (r: Route) => void
  demoMode: boolean
  backendHealth: 'checking' | 'ok' | 'offline'
  preview: PreviewState
  setPreview: (p: PreviewState) => void
  updatedAt: string | null
  onRefresh: () => void
  refreshing: boolean
  largeText: boolean
  setLargeText: (v: boolean) => void
  onReplayIntro: () => void
  canReplay: boolean
}) {
  const nav = usePopover()
  const loc = usePopover()
  const acct = usePopover()
  const offline = demoMode ? preview === 'offline' : backendHealth === 'offline'

  const statusText = demoMode
    ? offline
      ? 'Source unreachable (demo)'
      : 'Demonstration mode'
    : backendHealth === 'checking'
      ? 'Checking API…'
      : backendHealth === 'offline'
        ? 'Backend unreachable'
        : 'API connected'

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-stretch border-b border-line bg-surface px-3 lg:px-6">
      {/* Collapsed navigation < 1024px */}
      <div ref={nav.ref} className="relative flex items-center lg:hidden">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={nav.open}
          onClick={() => nav.setOpen((v) => !v)}
          className="mr-2 inline-flex h-9 items-center gap-2 rounded-[6px] px-2 text-sm font-medium text-ink hover:bg-accent-soft/60"
        >
          {nav.open ? <X className="size-4" aria-hidden /> : <Menu className="size-4" aria-hidden />}
          <span className="sr-only sm:not-sr-only">{NAV.find((n) => n.route === route)?.label ?? 'Menu'}</span>
        </button>
        {nav.open && (
          <MenuPanel className="top-full left-0 mt-1 w-56">
            <nav aria-label="Primary">
              {NAV.map((n) => (
                <MenuItem
                  key={n.route}
                  selected={route === n.route}
                  icon={route === n.route ? <Check /> : <span />}
                  onClick={() => {
                    nav.close()
                    onNavigate(n.route)
                  }}
                >
                  {n.label}
                </MenuItem>
              ))}
            </nav>
          </MenuPanel>
        )}
      </div>

      <a
        href="#/overview"
        onClick={(e) => {
          e.preventDefault()
          onNavigate('overview')
        }}
        className="mr-8 flex items-center gap-3"
        aria-label="NETRA, go to Overview"
      >
        <Wordmark />
        <span className="hidden border-l border-line pl-3 text-xs text-muted xl:inline">SIH Prototype</span>
      </a>

      <nav aria-label="Primary" className="hidden items-stretch gap-1 lg:flex">
        {NAV.map((n) => {
          const active = route === n.route
          return (
            <a
              key={n.route}
              href={`#/${n.route}`}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault()
                onNavigate(n.route)
              }}
              className={cx(
                'relative flex items-center px-3 text-sm transition-colors',
                active
                  ? 'nav-active font-semibold text-ink after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-accent'
                  : 'text-muted hover:text-ink',
              )}
            >
              {n.label}
            </a>
          )
        })}
      </nav>

      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <div
          className={cx('hidden items-center gap-2 pr-1 text-xs xl:flex', offline ? 'text-err' : 'text-muted')}
          title={
            demoMode
              ? 'Explicit VITE_DEMO_MODE=true is active. No backend requests are sent.'
              : offline
                ? 'The NETRA backend API could not be reached.'
                : 'Connected to /api/v1 backend. /health confirms API process only, not database readiness.'
          }
        >
          {offline ? (
            <WifiOff className="size-3.5" aria-hidden />
          ) : (
            <span
              className={cx(
                'size-1.5 rounded-full',
                demoMode ? 'border border-muted' : backendHealth === 'ok' ? 'bg-ok' : 'border border-muted',
              )}
              aria-hidden
            />
          )}
          <span>{statusText}</span>
          {updatedAt && (
            <>
              <span className="text-line-strong" aria-hidden>·</span>
              <span>Updated <time className="font-mono text-ink">{updatedAt}</time></span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh data"
          title="Refresh data"
          className="inline-flex size-8 items-center justify-center rounded-[6px] text-muted hover:bg-accent-soft/70 hover:text-ink"
        >
          <RefreshCw className={cx('size-4', refreshing && 'animate-spin')} aria-hidden />
        </button>

        <div ref={loc.ref} className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={loc.open}
            onClick={() => loc.setOpen((v) => !v)}
            aria-label="Location: Coimbatore"
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line px-2.5 text-[13px] text-ink hover:border-line-strong"
          >
            <MapPin className="size-3.5 text-muted" aria-hidden />
            <span className="hidden md:inline">Coimbatore</span>
            <ChevronDown className="size-3.5 text-muted" aria-hidden />
          </button>
          {loc.open && (
            <MenuPanel className="top-full right-0 mt-1 w-64">
              <MenuItem selected icon={<Check />} onClick={loc.close}>
                Coimbatore, Tamil Nadu
              </MenuItem>
              <p className="px-2.5 pt-1 pb-2 text-xs text-muted">No other locations are configured.</p>
            </MenuPanel>
          )}
        </div>

        <div ref={acct.ref} className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={acct.open}
            onClick={() => acct.setOpen((v) => !v)}
            aria-label="Settings and help"
            className="inline-flex h-8 items-center gap-1.5 rounded-full pr-1.5 pl-0.5 hover:bg-accent-soft/60"
          >
            <span className="flex size-7 items-center justify-center rounded-full bg-ink text-[11px] font-semibold text-canvas">
              {demoMode ? 'DM' : 'OP'}
            </span>
            <ChevronDown className="size-3.5 text-muted" aria-hidden />
          </button>
          {acct.open && (
            <MenuPanel className="top-full right-0 mt-1 w-72">
              <div className="border-b border-line px-2.5 pt-2 pb-2.5">
                <p className="text-sm font-medium text-ink">{demoMode ? 'Demo operator' : 'Local operator'}</p>
                <p className="text-xs text-muted">
                  {demoMode ? 'Explicit demo mode · no backend' : 'No backend auth configured yet'}
                </p>
              </div>
              <div className="py-1">
                <MenuItem
                  icon={<PlayCircle />}
                  disabled={!canReplay}
                  hint={canReplay ? undefined : 'Reduced motion'}
                  onClick={() => {
                    acct.close()
                    onReplayIntro()
                  }}
                >
                  Replay introduction
                </MenuItem>
                <MenuItem icon={<ALargeSmall />} hint={largeText ? 'On' : 'Off'} onClick={() => setLargeText(!largeText)}>
                  Larger text
                </MenuItem>
                <MenuItem
                  icon={<BookOpen />}
                  onClick={() => {
                    acct.close()
                    onNavigate('handoff')
                  }}
                >
                  Design system &amp; handoff
                </MenuItem>
              </div>
              {demoMode && (
                <div className="border-t border-line py-1">
                  <p className="flex items-center gap-1.5 px-2.5 pt-1.5 pb-1 text-xs text-muted">
                    <Layers className="size-3.5" aria-hidden />
                    Demo data state
                  </p>
                  {STATES.map((s) => (
                    <MenuItem
                      key={s.value}
                      selected={preview === s.value}
                      icon={preview === s.value ? <Check /> : <span />}
                      onClick={() => {
                        setPreview(s.value)
                        acct.close()
                      }}
                    >
                      {s.label}
                    </MenuItem>
                  ))}
                </div>
              )}
            </MenuPanel>
          )}
        </div>
      </div>
    </header>
  )
}
