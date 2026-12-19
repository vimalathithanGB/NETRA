import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Pause, Maximize, Volume2, VolumeX, WifiOff, RotateCcw, Video, Map as MapIcon, Square, LayoutGrid, PanelRight, ArrowRight, Film, Server, AlertCircle } from 'lucide-react'
import { camLabel, fmtDuration, type Camera, type CamStatus } from '../data'
import { toGisCameras } from '../api'
import type { ScreenProps } from '../nav'
import { Toolbar, Segmented, SearchInput, Select, CamStatusLabel, camMeta, Mono, MapSlot, Drawer, Button, Skeleton, StateMessage, RetryButton, ReviewLabel, DemoNote, cx } from '../ui'

type Filter = 'all' | CamStatus

function VideoTile({
  cam,
  compact,
  onRetry,
}: {
  cam: Camera
  compact?: boolean
  onRetry: () => void
}) {
  const [videoErr, setVideoErr] = useState(false)
  useEffect(() => setVideoErr(false), [cam.recordedVideoUrl])

  if (cam.status === 'offline' || !cam.recordedVideoUrl || videoErr) {
    const title = cam.status === 'offline'
      ? `Marked offline: ${cam.id}`
      : videoErr
        ? `Video failed to load (${cam.id})`
        : `No video feed available for ${cam.id}`
    const subtitle = cam.status === 'offline'
      ? cam.lastFrame
        ? `Last metadata value: ${cam.lastFrame}`
        : 'No signal reported.'
      : videoErr
        ? 'The backend returned an error or missing MP4 for this job.'
        : 'Configured in database without a live RTSP stream or completed video job.'

    return (
      <div className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
        {cam.status === 'offline' ? (
          <WifiOff className="size-5 text-[#ff8a98]" aria-hidden />
        ) : videoErr ? (
          <AlertCircle className="size-5 text-[#ff8a98]" aria-hidden />
        ) : (
          <Server className="size-5 text-[#b3b3b3]" aria-hidden />
        )}
        <div>
          <p className="text-sm font-medium text-white">{title}</p>
          {!compact && <p className="mt-1 text-[13px] text-[#b3b3b3]">{subtitle}</p>}
        </div>
        {!compact && (
          <button
            type="button"
            onClick={() => {
              setVideoErr(false)
              onRetry()
            }}
            className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-white/20 px-3 text-[13px] text-white hover:bg-white/10"
          >
            <RotateCcw className="size-4" aria-hidden />Refresh jobs
          </button>
        )}
      </div>
    )
  }

  return (
    <video
      key={cam.recordedVideoUrl}
      src={cam.recordedVideoUrl}
      muted
      playsInline
      controls={false}
      onError={() => setVideoErr(true)}
      className="size-full object-contain bg-[#0f0f0f]"
    />
  )
}

function Player({ cam, onRetry }: { cam: Camera; onRetry: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState('1')
  const [videoErr, setVideoErr] = useState(false)

  useEffect(() => {
    setCurrentTime(0)
    setDuration(0)
    setPlaying(false)
    setVideoErr(false)
  }, [cam.id, cam.recordedVideoUrl])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = Number(speed)
  }, [speed])

  const hasVideo = Boolean(cam.recordedVideoUrl) && cam.status !== 'offline' && !videoErr

  const togglePlay = () => {
    const v = videoRef.current
    if (!v || !hasVideo) return
    if (v.paused) {
      v.play().catch(() => setVideoErr(true))
    } else {
      v.pause()
    }
  }

  const handleSeek = (next: number) => {
    const v = videoRef.current
    if (!v) return
    v.currentTime = next
    setCurrentTime(next)
  }

  const toggleMute = () => {
    const v = videoRef.current
    const next = !muted
    setMuted(next)
    if (v) v.muted = next
  }

  const fs = () =>
    document.fullscreenElement
      ? document.exitFullscreen().catch(() => {})
      : containerRef.current?.requestFullscreen?.().catch(() => {})

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col bg-[#0f0f0f]">
      <div className="flex min-h-[300px] flex-1 items-center justify-center overflow-hidden py-3">
        {hasVideo ? (
          <video
            ref={videoRef}
            key={cam.recordedVideoUrl!}
            src={cam.recordedVideoUrl!}
            muted={muted}
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration
              setDuration(Number.isFinite(d) ? d : 0)
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() => {
              setPlaying(false)
              setVideoErr(true)
            }}
            className="max-h-full w-full object-contain"
          />
        ) : (
          <VideoTile cam={{ ...cam, recordedVideoUrl: videoErr ? null : cam.recordedVideoUrl }} onRetry={() => { setVideoErr(false); onRetry() }} />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-white/10 px-3 py-2 text-[#e6e6e6] [&_button:focus-visible]:outline-[#ff6b7d]">
        <button
          type="button"
          disabled={!hasVideo}
          onClick={togglePlay}
          aria-label={playing ? 'Pause' : 'Play'}
          className="inline-flex size-8 items-center justify-center rounded-[6px] hover:bg-white/10 disabled:opacity-40"
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </button>
        {hasVideo ? (
          <div className="flex min-w-[200px] flex-1 items-center gap-3">
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(currentTime, duration || 0)}
              disabled={!duration}
              onChange={(e) => handleSeek(+e.target.value)}
              aria-label="Seek"
              className="h-1 flex-1 accent-[#e5394f]"
            />
            <Mono className="text-xs whitespace-nowrap text-[#b3b3b3]">
              {fmtDuration(currentTime)} / {duration > 0 ? fmtDuration(duration) : '--:--'}
            </Mono>
            <select
              aria-label="Playback speed"
              value={speed}
              onChange={(e) => setSpeed(e.target.value)}
              className="h-7 rounded-[4px] border border-white/15 bg-transparent px-1.5 text-xs [&>option]:text-ink"
            >
              {['0.25', '0.5', '1', '2'].map((s) => (
                <option key={s} value={s}>{s}×</option>
              ))}
            </select>
          </div>
        ) : (
          <span className="flex-1 text-xs text-[#b3b3b3]">
            {cam.status === 'offline' ? 'Camera marked offline' : videoErr ? 'Playback failed' : 'No live stream or recorded job attached'}
          </span>
        )}
        <span className="hidden items-center gap-1.5 text-xs text-[#b3b3b3] md:inline-flex">
          {cam.recordedJobId ? (
            <>
              <Film className="size-3.5" aria-hidden />
              Recorded replay ({cam.recordedJobId})
            </>
          ) : (
            camMeta[cam.status].note
          )}
        </span>
        <button
          type="button"
          disabled={!hasVideo}
          aria-label={muted ? 'Unmute' : 'Mute'}
          onClick={toggleMute}
          className="inline-flex size-8 items-center justify-center rounded-[6px] hover:bg-white/10 disabled:opacity-40"
        >
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </button>
        <button type="button" aria-label="Fullscreen" onClick={fs} className="inline-flex size-8 items-center justify-center rounded-[6px] hover:bg-white/10">
          <Maximize className="size-4" />
        </button>
      </div>
    </div>
  )
}

export default function Monitor({ go, onRetry, selectedId, setSelectedId, shared }: ScreenProps & { selectedId: string; setSelectedId: (id: string) => void }) {
  const { cameras, camerasStatus, camerasError, plates, demoMode } = shared
  const [view, setView] = useState<'video' | 'map'>('video')
  const [layout, setLayout] = useState<'single' | 'grid'>('single')
  const [info, setInfo] = useState(false)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const gisCameras = useMemo(() => toGisCameras(cameras), [cameras])

  const list = useMemo(
    () =>
      cameras.filter(
        (c) =>
          (filter === 'all' || c.status === filter) &&
          `${c.id} ${c.name} ${c.location ?? ''}`.toLowerCase().includes(q.toLowerCase()),
      ),
    [cameras, q, filter],
  )

  const cam = cameras.find((c) => c.id === selectedId) ?? cameras[0] ?? null
  const camObs = cam ? plates.filter((p) => p.camera === cam.id) : []
  const counts = (s: CamStatus) => cameras.filter((c) => c.status === s).length
  const gridCams = cam ? [cam, ...cameras.filter((c) => c.id !== cam.id)].slice(0, 4) : []

  if (camerasStatus === 'error' || camerasStatus === 'offline') {
    return (
      <StateMessage
        kind={camerasStatus === 'offline' ? 'offline' : 'error'}
        title="Camera registry unavailable"
        body={camerasError?.detail ?? 'Feeds cannot be listed until the backend responds.'}
        action={<RetryButton onClick={onRetry} />}
      />
    )
  }
  if (camerasStatus === 'ready' && cameras.length === 0) {
    return <StateMessage kind="empty" title="No cameras configured" body="Cameras appear here once registered in the backend." />
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <Segmented
          label="View"
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: 'video', label: <><Video aria-hidden />Cameras</> },
            { value: 'map', label: <><MapIcon aria-hidden />Map</> },
          ]}
        />
        {view === 'video' && (
          <Segmented
            label="Layout"
            size="sm"
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'single', label: <><Square aria-hidden />Single</> },
              { value: 'grid', label: <><LayoutGrid aria-hidden />Grid</> },
            ]}
          />
        )}
        <span className="hidden text-xs text-muted xl:inline">
          Detection overlays are burned into processed MP4 replays (live RTSP not connected).
        </span>
        <div className="ml-auto flex items-center gap-4">
          <span className="hidden text-xs text-muted 2xl:inline">
            {counts('recorded')} recorded · {counts('configured')} no feed · {counts('offline')} offline
          </span>
          {demoMode && <DemoNote className="hidden xl:inline-flex" />}
          <Button size="sm" variant={info ? 'primary' : 'secondary'} aria-pressed={info} disabled={!cam} onClick={() => setInfo((v) => !v)}>
            <PanelRight aria-hidden />Camera details
          </Button>
        </div>
      </Toolbar>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Directory */}
        <aside aria-label="Camera directory" className="flex max-h-72 shrink-0 flex-col border-b border-line bg-surface md:max-h-none md:w-64 md:border-r md:border-b-0 xl:w-72">
          <div className="space-y-2 p-3">
            <SearchInput value={q} onChange={setQ} label="Search cameras" placeholder="Name, ID or location" />
            <Select
              label="Filter by source"
              value={filter}
              onChange={(v) => setFilter(v as Filter)}
              options={[
                { value: 'all', label: `All sources (${cameras.length})` },
                ...(['live', 'recorded', 'simulated', 'configured', 'offline'] as CamStatus[])
                  .filter((s) => counts(s) > 0 || s === 'recorded' || s === 'configured' || s === 'offline')
                  .map((s) => ({ value: s, label: `${camMeta[s].label} (${counts(s)})` })),
              ]}
            />
          </div>
          {camerasStatus === 'loading' ? (
            <div className="space-y-1.5 px-3">{Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : list.length === 0 ? (
            <StateMessage compact kind="empty" title="No matching cameras" body="Try another name or source." />
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto border-t border-line scrollbar-thin">
              {list.map((c) => {
                const active = cam?.id === c.id
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedId(c.id)}
                      className={cx('relative w-full border-b border-line px-4 py-2.5 text-left transition-colors', active ? 'bg-accent-soft' : 'hover:bg-subtle')}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-accent" aria-hidden />}
                      <span className="flex items-center justify-between gap-2">
                        <Mono className={cx('font-medium', active ? 'text-accent' : 'text-ink')}>{c.id}</Mono>
                        <CamStatusLabel status={c.status} />
                      </span>
                      <span className="mt-0.5 block truncate text-[13px] text-muted">{camLabel(c)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>

        {/* Viewing area — persistent MapSlot when view==='map' */}
        <section aria-label="Viewing area" className="anim-fade flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-canvas">
          {camerasStatus === 'loading' || !cam ? (
            <div className="m-4 flex-1 skeleton" />
          ) : view === 'map' ? (
            <MapSlot
              className="min-h-[420px] flex-1"
              cameras={gisCameras}
              selectedCameraId={cam.id}
              onSelectCamera={(c) => {
                if (c) setSelectedId(c.id)
              }}
            />
          ) : layout === 'single' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line bg-surface px-4 py-2.5 lg:px-6">
                <div className="flex min-w-0 items-baseline gap-3">
                  <h1 className="truncate text-[15px] font-semibold text-ink">{camLabel(cam)}</h1>
                  <Mono className="text-muted">{cam.id}</Mono>
                </div>
                <CamStatusLabel status={cam.status} />
              </div>
              <Player cam={cam} onRetry={onRetry} />
              <div className="border-t border-line bg-surface px-4 py-3 lg:px-6">
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold text-ink">Observations from {cam.id}</h2>
                  <span className="text-xs text-muted">{camObs.length} in loaded batch</span>
                </div>
                {camObs.length === 0 ? (
                  <p className="py-2 text-[13px] text-muted">No plate readings for {cam.id} in the loaded batch.</p>
                ) : (
                  <ul key={cam.id} className="anim-stagger flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
                    {camObs.map((p) => (
                      <li key={p.id} className="shrink-0">
                        <button
                          type="button"
                          onClick={() => go.observation(p.id)}
                          className="lift flex w-44 flex-col gap-1 rounded-[6px] border border-line px-3 py-2 text-left hover:border-line-strong hover:bg-subtle"
                        >
                          <span className="flex items-baseline justify-between">
                            <Mono className="font-medium text-ink">{p.text}</Mono>
                            <Mono className="text-[11px] text-muted">{p.time}</Mono>
                          </span>
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs text-muted">{p.vehicleClass}</span>
                            <ReviewLabel status={p.status} />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : (
            <div className="anim-stagger grid flex-1 auto-rows-min grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:p-4">
              {gridCams.map((c) => {
                const active = c.id === cam.id
                return (
                  <div key={c.id} className={cx('overflow-hidden rounded-[6px] border bg-surface', active ? 'border-accent ring-1 ring-accent' : 'border-line')}>
                    <div className="flex items-center justify-between gap-2 px-3 py-2">
                      <button type="button" onClick={() => setSelectedId(c.id)} aria-pressed={active} className="flex min-w-0 items-baseline gap-2 text-left">
                        <Mono className={cx('font-medium', active ? 'text-accent' : 'text-ink')}>{c.id}</Mono>
                        <span className="truncate text-xs text-muted">{camLabel(c)}</span>
                      </button>
                      <span className="flex items-center gap-2">
                        <CamStatusLabel status={c.status} />
                        <Button size="sm" variant="ghost" onClick={() => { setSelectedId(c.id); setLayout('single') }} aria-label={`Open ${c.id} in single view`}>
                          <ArrowRight aria-hidden />
                        </Button>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedId(c.id)}
                      aria-label={`Select ${c.id}`}
                      className="flex aspect-video w-full items-center justify-center overflow-hidden bg-[#0f0f0f]"
                    >
                      <VideoTile cam={c} compact onRetry={onRetry} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {cam && (
          <Drawer
            open={info}
            onClose={() => setInfo(false)}
            label="Camera details"
            width="w-[320px]"
            title={camLabel(cam)}
            subtitle={<Mono className="text-xs">{cam.id}</Mono>}
            footer={
              <div className="flex gap-2">
                <Button size="sm" className="flex-1" onClick={() => setView('map')} disabled={view === 'map'}>
                  <MapIcon aria-hidden />Show on map
                </Button>
                <Button size="sm" className="flex-1" disabled={!camObs.length} onClick={() => camObs[0] && go.observation(camObs[0].id)}>
                  Review readings
                </Button>
              </div>
            }
          >
            <dl key={cam.id} className="anim-fade divide-y divide-line text-[13px]">
              {[
                ['Feed status', <CamStatusLabel key="s" status={cam.status} />],
                ['DB status field', cam.configuredStatus ?? 'unknown'],
                ['Source note', camMeta[cam.status].note],
                ['Recorded job', cam.recordedJobId ? <Mono key="j">{cam.recordedJobId}</Mono> : <span className="text-muted">None</span>],
                ['Location', cam.location ?? <span className="text-muted">Not provided</span>],
                ['Coordinates', cam.coords ? <Mono key="c">{cam.coords[0].toFixed(4)}° N, {cam.coords[1].toFixed(4)}° E</Mono> : <span className="text-muted">Not provided</span>],
                ['Configured FPS', cam.fps ? `${cam.fps} fps (config)` : <span className="text-muted">Not available</span>],
                ['Speed limit', cam.speedLimitKmh ? `${cam.speedLimitKmh} km/h` : <span className="text-muted">Not available</span>],
                ['Plate readings', `${camObs.length} (in loaded batch)`],
              ].map(([k, v]) => (
                <div key={k as string} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 px-4 py-2.5">
                  <dt className="text-muted">{k}</dt>
                  <dd className="text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </Drawer>
        )}
      </div>
    </div>
  )
}
