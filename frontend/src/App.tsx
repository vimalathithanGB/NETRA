import { useCallback, useEffect, useMemo, useState } from 'react'
import { WifiOff } from 'lucide-react'
import type { PreviewState, Route } from './data'
import { API_LIMITS, DEMO_MODE, adaptCameras, adaptPlateCaptures, netraApi, useAsyncResource } from './api'
import { demoCameras, demoPlates } from './demoFixtures'
import AppHeader from './AppHeader'
import Intro, { shouldPlayIntro, introAllowed } from './Intro'
import type { Go, SharedData } from './nav'
import { Button } from './ui'
import Overview from './screens/Overview'
import Monitor from './screens/Monitor'
import Investigate, { initialInv, type InvState } from './screens/Investigate'
import Analytics from './screens/Analytics'
import VideoLab, { initialLab, type LabState } from './screens/VideoLab'
import Handoff from './screens/Handoff'

const ROUTES: Route[] = ['overview', 'monitor', 'investigate', 'analytics', 'lab', 'handoff']
const readRoute = (): Route => {
  const r = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] as Route
  return ROUTES.includes(r) ? r : 'overview'
}
const formatClock = (d: Date) => d.toLocaleTimeString('en-GB', { hour12: false })

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute)
  // Intro plays once per tab session (and never with reduced motion); navigation never re-triggers it.
  // Data loading starts immediately on mount, completely independent of intro completion.
  const [intro, setIntro] = useState(shouldPlayIntro)
  const [introRun, setIntroRun] = useState(0)
  const [preview, setPreview] = useState<PreviewState>('populated')
  const [largeText, setLargeText] = useState(false)
  const [monitorCam, setMonitorCam] = useState('')
  const [inv, setInvState] = useState<InvState>(initialInv)
  const [lab, setLabState] = useState<LabState>(initialLab)

  const setInv = useCallback(
    (u: Partial<InvState> | ((s: InvState) => Partial<InvState>)) =>
      setInvState((s) => ({ ...s, ...(typeof u === 'function' ? u(s) : u) })),
    [],
  )
  const setLab = useCallback(
    (u: (s: LabState) => Partial<LabState>) =>
      setLabState((s) => {
        const p = u(s)
        return Object.keys(p).length ? { ...s, ...p } : s
      }),
    [],
  )

  // Live API resources (disabled only when explicit VITE_DEMO_MODE=true is set).
  const liveEnabled = !DEMO_MODE
  const healthRes = useAsyncResource((signal) => netraApi.health(signal), [], liveEnabled)
  const camerasRes = useAsyncResource((signal) => netraApi.cameras(signal), [], liveEnabled)
  const jobsRes = useAsyncResource((signal) => netraApi.videoJobs(signal), [], liveEnabled)
  const platesRes = useAsyncResource(
    (signal) => netraApi.plateCaptures(API_LIMITS.investigatePlates, signal),
    [],
    liveEnabled,
  )

  const cameras = useMemo(() => {
    if (DEMO_MODE) return preview === 'empty' ? [] : demoCameras
    if (!camerasRes.data) return []
    return adaptCameras(camerasRes.data, jobsRes.data ?? [])
  }, [camerasRes.data, jobsRes.data, preview])

  const plates = useMemo(() => {
    if (DEMO_MODE) return preview === 'empty' ? [] : demoPlates
    if (!platesRes.data) return []
    return adaptPlateCaptures(platesRes.data)
  }, [platesRes.data, preview])

  // Select first available camera when real cameras finish loading.
  useEffect(() => {
    if (!cameras.length) return
    setMonitorCam((prev) => (prev && cameras.some((c) => c.id === prev) ? prev : cameras[0].id))
  }, [cameras])

  useEffect(() => {
    const f = () => setRoute(readRoute())
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('text-large', largeText)
  }, [largeText])
  useEffect(() => {
    const names: Record<Route, string> = {
      overview: 'Overview',
      monitor: 'Monitor',
      investigate: 'Investigate',
      analytics: 'Analytics',
      lab: 'Video Lab',
      handoff: 'Design & handoff',
    }
    document.title = `${names[route]} · NETRA`
  }, [route])

  const navigate = useCallback((r: Route) => {
    if (readRoute() !== r) window.location.hash = `/${r}`
    setRoute(r)
  }, [])

  const refreshAll = useCallback(() => {
    if (DEMO_MODE) return
    healthRes.reload()
    camerasRes.reload()
    jobsRes.reload()
    platesRes.reload()
  }, [healthRes, camerasRes, jobsRes, platesRes])

  const replayIntro = () => {
    if (!introAllowed()) return
    setIntroRun((n) => n + 1)
    setIntro(true)
  }

  const go: Go = useMemo(
    () => ({
      route: navigate,
      camera: (id) => {
        setMonitorCam(id)
        navigate('monitor')
      },
      observation: (id) => {
        setInv({ tab: 'plates', obsId: id })
        navigate('investigate')
      },
      vehicle: (id) => {
        setInv({ tab: 'search', vehicleId: id })
        navigate('investigate')
      },
      search: (q) => {
        setInv((s) => ({
          tab: 'search',
          vehicleId: null,
          query: q,
          recent: [q, ...s.recent.filter((r) => r !== q)].slice(0, 6),
        }))
        navigate('investigate')
      },
    }),
    [navigate, setInv],
  )

  const backendHealth: 'checking' | 'ok' | 'offline' = DEMO_MODE
    ? preview === 'offline'
      ? 'offline'
      : 'ok'
    : healthRes.status === 'loading'
      ? 'checking'
      : healthRes.status === 'ready' && healthRes.data?.status === 'ok'
        ? 'ok'
        : 'offline'

  const anyRefreshing =
    liveEnabled &&
    (healthRes.status === 'loading' ||
      camerasRes.status === 'loading' ||
      jobsRes.status === 'loading' ||
      platesRes.status === 'loading')

  const latestUpdate = useMemo(() => {
    const times = [healthRes.updatedAt, camerasRes.updatedAt, jobsRes.updatedAt, platesRes.updatedAt]
      .filter((d): d is Date => d != null)
      .sort((a, b) => b.getTime() - a.getTime())
    return times[0] ? formatClock(times[0]) : null
  }, [healthRes.updatedAt, camerasRes.updatedAt, jobsRes.updatedAt, platesRes.updatedAt])

  const effectiveState: PreviewState = DEMO_MODE
    ? preview
    : backendHealth === 'offline' && camerasRes.status === 'offline' && platesRes.status === 'offline'
      ? 'offline'
      : 'populated'

  const shared: SharedData = {
    demoMode: DEMO_MODE,
    backendHealth,
    camerasStatus: DEMO_MODE ? (preview === 'loading' ? 'loading' : preview === 'error' ? 'error' : preview === 'offline' ? 'offline' : 'ready') : camerasRes.status,
    cameras,
    camerasError: camerasRes.error,
    platesStatus: DEMO_MODE ? (preview === 'loading' ? 'loading' : preview === 'error' ? 'error' : preview === 'offline' ? 'offline' : 'ready') : platesRes.status,
    plates,
    platesError: platesRes.error,
    jobsStatus: DEMO_MODE ? (preview === 'loading' ? 'loading' : preview === 'error' ? 'error' : preview === 'offline' ? 'offline' : 'ready') : jobsRes.status,
    jobs: jobsRes.data ?? [],
    jobsError: jobsRes.error,
    updatedAt: latestUpdate,
    refreshAll,
  }

  const common = { state: effectiveState, go, onRetry: refreshAll, shared }

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[200] focus:rounded-[6px] focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        Skip to content
      </a>
      <div className={`flex h-dvh flex-col overflow-hidden bg-canvas ${intro ? 'animate-shell-in' : ''}`}>
        <AppHeader
          route={route}
          onNavigate={navigate}
          demoMode={DEMO_MODE}
          backendHealth={backendHealth}
          preview={preview}
          setPreview={setPreview}
          updatedAt={latestUpdate}
          onRefresh={refreshAll}
          refreshing={anyRefreshing}
          largeText={largeText}
          setLargeText={setLargeText}
          onReplayIntro={replayIntro}
          canReplay={introAllowed()}
        />
        {DEMO_MODE && (
          <div role="status" className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-subtle px-4 py-1.5 text-xs text-muted lg:px-6">
            <span>Explicit demonstration mode is enabled (`VITE_DEMO_MODE=true`). No backend data is queried.</span>
          </div>
        )}
        {!DEMO_MODE && backendHealth === 'offline' && (
          <div
            role="status"
            className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#5a1a22] bg-err-soft px-4 py-2 text-[13px] text-err lg:px-6"
          >
            <WifiOff className="size-4 shrink-0" aria-hidden />
            <span className="flex-1">
              Data source unreachable. No demonstration data is substituted.
              {latestUpdate && <> Last successful response at <span className="font-mono">{latestUpdate}</span>.</>}
            </span>
            <Button size="sm" variant="danger" onClick={refreshAll}>Try again</Button>
          </div>
        )}
        <main
          id="main"
          tabIndex={-1}
          className={`min-h-0 flex-1 overflow-x-hidden focus:outline-none ${route === 'overview' ? 'overflow-y-auto scrollbar-thin' : 'overflow-hidden'}`}
        >
          <div key={route} className={route === 'overview' ? 'anim-page min-h-full' : 'anim-page h-full'}>
            {route === 'overview' && <Overview {...common} />}
            {route === 'monitor' && <Monitor {...common} selectedId={monitorCam} setSelectedId={setMonitorCam} />}
            {route === 'investigate' && <Investigate {...common} inv={inv} setInv={setInv} />}
            {route === 'analytics' && <Analytics {...common} />}
            {route === 'lab' && <VideoLab {...common} lab={lab} setLab={setLab} />}
            {route === 'handoff' && <Handoff onReplayIntro={replayIntro} canReplay={introAllowed()} />}
          </div>
        </main>
      </div>
      {intro && <Intro key={introRun} onDone={() => setIntro(false)} />}
    </>
  )
}
