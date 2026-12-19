import { useMemo, useState } from 'react'
import { ArrowRight, WifiOff, Film, Server, FlaskConical } from 'lucide-react'
import { camLabel } from '../data'
import { API_LIMITS, adaptAnalyticsSummary, netraApi, toGisCameras, useAsyncResource } from '../api'
import { demoAnalytics, demoVehicles } from '../demoFixtures'
import type { ScreenProps } from '../nav'
import { Segmented, Mono, ReviewLabel, DemoNote, MapSlot, Skeleton, StateMessage, RetryButton, Button, SectionHead, CountUp, cx } from '../ui'
import { TrendChart, BarList, ClassMix } from '../charts'

type Range = 'hour' | 'today' | 'week'
const RANGE: Record<Range, string> = { hour: 'Last hour', today: 'Today', week: 'Last 7 days' }

const nowIst = () => {
  try {
    const now = new Date()
    const date = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }).format(now)
    const time = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata',
    }).format(now)
    return { date, time }
  } catch {
    return { date: new Date().toLocaleDateString('en-GB'), time: new Date().toLocaleTimeString('en-GB', { hour12: false }).slice(0, 5) }
  }
}

export default function Overview({ state, go, onRetry, shared }: ScreenProps) {
  const [range, setRange] = useState<Range>('today')
  const { cameras, camerasStatus, camerasError, plates, platesStatus, platesError, demoMode } = shared

  const vehiclesRes = useAsyncResource(
    (signal) => netraApi.vehicles({ limit: API_LIMITS.overviewVehicles }, signal),
    [],
    !demoMode,
  )
  const analyticsRes = useAsyncResource(
    (signal) => netraApi.analyticsSummary(signal),
    [],
    !demoMode,
  )

  const analytics = useMemo(() => {
    if (demoMode) return state === 'empty' ? null : demoAnalytics
    if (!analyticsRes.data) return null
    return adaptAnalyticsSummary(analyticsRes.data)
  }, [demoMode, analyticsRes.data, state])

  const vehicles = demoMode ? (state === 'empty' ? [] : demoVehicles) : (vehiclesRes.data ?? [])
  const gisCameras = useMemo(() => toGisCameras(cameras), [cameras])
  const camById = useMemo(() => new Map(cameras.map((c) => [c.id, c])), [cameras])

  const recordedCount = cameras.filter((c) => c.status === 'recorded').length
  const simulatedCount = cameras.filter((c) => c.status === 'simulated').length
  const offlineCams = cameras.filter((c) => c.status === 'offline')
  const noFeedCount = cameras.filter((c) => c.status === 'configured').length
  const liveCount = cameras.filter((c) => c.status === 'live').length

  const loadedCrossCamera = demoMode
    ? demoVehicles.filter((v) => (v.cameraCount ?? v.sightings.length) > 1).length
    : (vehiclesRes.data ?? []).filter((v) => (v.camera_count ?? v.camera_observations?.length ?? 0) > 1).length

  const loadedNeedsReview = plates.filter((p) => p.status === 'review').length
  const vehiclesAtCap = !demoMode && (vehiclesRes.data?.length ?? 0) >= API_LIMITS.overviewVehicles
  const platesAtCap = !demoMode && plates.length >= API_LIMITS.investigatePlates

  const camLoading = camerasStatus === 'loading'
  const camErr = camerasStatus === 'error' || camerasStatus === 'offline'
  const vehLoading = !demoMode && vehiclesRes.status === 'loading'
  const vehErr = !demoMode && (vehiclesRes.status === 'error' || vehiclesRes.status === 'offline')
  const plateLoading = platesStatus === 'loading'
  const plateErr = platesStatus === 'error' || platesStatus === 'offline'

  const issues = useMemo(() => {
    return cameras
      .filter((c) => c.status !== 'live')
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        icon:
          c.status === 'offline' ? (
            <WifiOff className="size-3.5 text-err" aria-hidden />
          ) : c.status === 'recorded' ? (
            <Film className="size-3.5 text-muted" aria-hidden />
          ) : c.status === 'simulated' ? (
            <FlaskConical className="size-3.5 text-accent" aria-hidden />
          ) : (
            <Server className="size-3.5 text-muted" aria-hidden />
          ),
        text:
          c.status === 'offline'
            ? c.lastFrame
              ? `Marked offline (last metadata: ${c.lastFrame})`
              : 'Marked offline'
            : c.status === 'recorded'
              ? 'Recorded job footage attached (not live)'
              : c.status === 'simulated'
                ? 'Simulated test feed (not live)'
                : 'Configured; no live stream connected',
        tone: c.status === 'offline' ? 'text-err' : 'text-muted',
      }))
  }, [cameras])

  const clock = nowIst()

  const handleRetryAll = () => {
    onRetry()
    if (!demoMode) {
      vehiclesRes.reload()
      analyticsRes.reload()
    }
  }

  return (
    <div className="mx-auto max-w-[1680px] px-4 pt-8 pb-12 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div>
          <p className="text-[13px] text-muted">
            {clock.date} · <Mono className="text-muted">{clock.time}</Mono> IST
          </p>
          <h1 className="mt-1 text-[32px] leading-[1.1] font-semibold tracking-[-0.02em] text-ink sm:text-[38px]">
            Coimbatore overview
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {demoMode && <DemoNote />}
          <div className="flex flex-col items-end gap-1">
            <Segmented
              label="Time range (not yet supported by backend)"
              value={range}
              onChange={setRange}
              options={(Object.keys(RANGE) as Range[]).map((r) => ({
                value: r,
                label: RANGE[r],
                title: 'Backend endpoints do not yet support date-range filtering.',
              }))}
            />
            {!demoMode && (
              <span className="text-[11px] text-muted">
                Backend time-range filtering unavailable; showing loaded records.
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Statistics strip — never presents paginated lengths as DB totals */}
      <dl className="anim-stagger mt-7 grid grid-cols-2 border-y border-t-ink border-b-line sm:grid-cols-3 lg:grid-cols-5">
        <div className="py-4 pr-4">
          <dt className="flex items-baseline justify-between gap-2 text-[13px] text-muted">
            Cameras<span className="text-[11px]">Configured</span>
          </dt>
          {camLoading ? (
            <Skeleton className="mt-2 h-7 w-14" />
          ) : (
            <dd className={cx('mt-1 text-[26px] leading-8 font-semibold tracking-tight tabular-nums', camErr ? 'text-line-strong' : 'text-ink')}>
              {camErr ? '—' : <CountUp value={cameras.length} />}
            </dd>
          )}
          <dd className="mt-0.5 truncate text-xs text-muted">
            {camErr ? (
              <span className="text-err">Unavailable</span>
            ) : (
              <>
                {liveCount > 0 && <><span className="text-ok">{liveCount} live</span> · </>}
                {recordedCount + simulatedCount} playback · {noFeedCount} no feed · <span className="text-err">{offlineCams.length} offline</span>
              </>
            )}
          </dd>
        </div>

        <div className="py-4 pr-4 lg:border-l lg:border-line lg:pl-5">
          <dt className="flex items-baseline justify-between gap-2 text-[13px] text-muted">
            Vehicles loaded<span className="text-[11px]">Limit {API_LIMITS.overviewVehicles}</span>
          </dt>
          {vehLoading ? (
            <Skeleton className="mt-2 h-7 w-14" />
          ) : (
            <dd className={cx('mt-1 text-[26px] leading-8 font-semibold tracking-tight tabular-nums', vehErr ? 'text-line-strong' : 'text-ink')}>
              {vehErr ? '—' : (
                <>
                  <CountUp value={vehicles.length} />
                  {vehiclesAtCap && <span className="text-muted">+</span>}
                </>
              )}
            </dd>
          )}
          <dd className="mt-0.5 truncate text-xs text-muted">
            {vehErr ? (
              <span className="text-err">Unavailable</span>
            ) : vehiclesAtCap ? (
              'Sample capped; total count unavailable'
            ) : (
              'Loaded from /api/v1/vehicles'
            )}
          </dd>
        </div>

        <div className="py-4 pr-4 lg:border-l lg:border-line lg:pl-5">
          <dt className="flex items-baseline justify-between gap-2 text-[13px] text-muted">
            Plate readings<span className="text-[11px]">Limit {API_LIMITS.investigatePlates}</span>
          </dt>
          {plateLoading ? (
            <Skeleton className="mt-2 h-7 w-14" />
          ) : (
            <dd className={cx('mt-1 text-[26px] leading-8 font-semibold tracking-tight tabular-nums', plateErr ? 'text-line-strong' : 'text-ink')}>
              {plateErr ? '—' : (
                <>
                  <CountUp value={plates.length} />
                  {platesAtCap && <span className="text-muted">+</span>}
                </>
              )}
            </dd>
          )}
          <dd className="mt-0.5 truncate text-xs text-muted">
            {plateErr ? (
              <span className="text-err">Unavailable</span>
            ) : platesAtCap ? (
              'Sample capped; total count unavailable'
            ) : (
              'Loaded from /api/v1/plates/captures'
            )}
          </dd>
        </div>

        <div className="py-4 pr-4 lg:border-l lg:border-line lg:pl-5">
          <dt className="flex items-baseline justify-between gap-2 text-[13px] text-muted">
            Needs review<span className="text-[11px]">In loaded set</span>
          </dt>
          {plateLoading ? (
            <Skeleton className="mt-2 h-7 w-14" />
          ) : (
            <dd className={cx('mt-1 text-[26px] leading-8 font-semibold tracking-tight tabular-nums', plateErr ? 'text-line-strong' : loadedNeedsReview > 0 ? 'text-warn' : 'text-ink')}>
              {plateErr ? '—' : <CountUp value={loadedNeedsReview} />}
            </dd>
          )}
          <dd className="mt-0.5 truncate text-xs text-muted">
            {plateErr ? <span className="text-err">Unavailable</span> : 'Non-stable OCR status'}
          </dd>
        </div>

        <div className="py-4 pr-4 lg:border-l lg:border-line lg:pl-5">
          <dt className="flex items-baseline justify-between gap-2 text-[13px] text-muted">
            Cross-camera<span className="text-[11px]">In loaded set</span>
          </dt>
          {vehLoading ? (
            <Skeleton className="mt-2 h-7 w-14" />
          ) : (
            <dd className={cx('mt-1 text-[26px] leading-8 font-semibold tracking-tight tabular-nums', vehErr ? 'text-line-strong' : 'text-ink')}>
              {vehErr ? '—' : <CountUp value={loadedCrossCamera} />}
            </dd>
          )}
          <dd className="mt-0.5 truncate text-xs text-muted">
            {vehErr ? <span className="text-err">Unavailable</span> : '2+ cameras in loaded vehicles'}
          </dd>
        </div>
      </dl>

      {/* Activity panel (left on desktop) + Map (remaining width) */}
      <div className="mt-8 grid grid-cols-1 gap-8 xl:grid-cols-[340px_minmax(0,1fr)] min-[1800px]:grid-cols-[400px_minmax(0,1fr)]">
        <aside aria-label="Activity" className="order-2 flex min-w-0 flex-col gap-6 self-start xl:order-1">
          <section>
            <SectionHead
              title="Recent observations"
              meta="From /api/v1/plates/captures"
              action={<Button variant="link" size="sm" onClick={() => go.route('investigate')}>All</Button>}
            />
            {plateLoading ? (
              <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div>
            ) : plateErr ? (
              <StateMessage
                compact
                kind={platesStatus === 'offline' ? 'offline' : 'error'}
                title="Observations unavailable"
                body={platesError?.detail ?? 'The plate-capture endpoint did not respond.'}
                action={<RetryButton onClick={handleRetryAll} />}
              />
            ) : plates.length === 0 ? (
              <StateMessage compact kind="empty" title="No observations yet" body="Readings appear as detections are ingested." />
            ) : (
              <ol className="anim-stagger divide-y divide-line border-y border-line">
                {plates.slice(0, 6).map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => go.observation(p.id)}
                      className="grid w-full grid-cols-[4.25rem_minmax(0,1fr)_auto] items-center gap-3 py-2.5 text-left hover:bg-subtle"
                    >
                      <Mono className="text-xs text-muted">{p.time.slice(0, 8)}</Mono>
                      <span className="min-w-0">
                        <Mono className="block truncate font-medium text-ink">{p.text}</Mono>
                        <span className="block truncate text-xs text-muted">
                          {p.vehicleClass} · <Mono className="text-xs">{p.camera}</Mono>
                        </span>
                      </span>
                      <ReviewLabel status={p.status} />
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section>
            <SectionHead title="Camera feed status" meta="Sources without verified live streams" />
            {camLoading ? (
              <Skeleton className="h-28" />
            ) : camErr ? (
              <StateMessage
                compact
                kind={camerasStatus === 'offline' ? 'offline' : 'error'}
                title="Cameras unavailable"
                body={camerasError?.detail ?? 'The camera registry did not respond.'}
                action={<RetryButton onClick={handleRetryAll} />}
              />
            ) : issues.length === 0 ? (
              <StateMessage compact kind="empty" title="No camera records" body="Register cameras in the backend to monitor them here." />
            ) : (
              <ul className="anim-stagger divide-y divide-line border-y border-line">
                {issues.map((it) => {
                  const c = camById.get(it.id)
                  if (!c) return null
                  return (
                    <li key={it.id}>
                      <button
                        type="button"
                        onClick={() => go.camera(it.id)}
                        className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-subtle"
                      >
                        {it.icon}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <Mono className="font-medium text-ink">{c.id}</Mono>
                            <span className="truncate text-xs text-muted">{camLabel(c)}</span>
                          </span>
                          <span className={cx('block text-xs', it.tone)}>{it.text}</span>
                        </span>
                        <ArrowRight className="size-3.5 text-muted" aria-hidden />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </aside>

        <section aria-label="City map" className="anim-fade order-1 flex min-h-0 min-w-0 flex-col xl:order-2">
          <MapSlot
            className="h-[clamp(360px,54vh,560px)] min-h-[360px] rounded-[6px] border border-line xl:h-auto xl:min-h-[480px] xl:flex-1"
            cameras={gisCameras}
            onSelectCamera={(cam) => {
              if (cam) go.camera(cam.id)
            }}
          />
          <div className="mt-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>
              Original MapLibre GL JS · OpenFreeMap · {gisCameras.length} mapped camera{gisCameras.length === 1 ? '' : 's'}
            </span>
            <Button variant="link" size="sm" onClick={() => go.route('monitor')}>
              Open camera workspace<ArrowRight aria-hidden />
            </Button>
          </div>
        </section>
      </div>

      {/* Analytics snapshot */}
      <section className="mt-10 border-t border-line pt-7" aria-label="Traffic summary">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-ink">Traffic summary</h2>
            <p className="mt-0.5 text-[13px] text-muted">
              {analytics
                ? `Storage: ${analytics.storageSource} · Origin: ${analytics.dataOrigin}${analytics.dataOrigin === 'simulated' ? ' (simulated artifact, not live traffic)' : analytics.dataOrigin === 'mixed' ? ' (contains simulated + unlabelled records)' : ''}`
                : 'Loaded from /api/v1/analytics/summary'}
            </p>
          </div>
          <Button variant="link" size="sm" onClick={() => go.route('analytics')}>
            Explore in Analytics<ArrowRight aria-hidden />
          </Button>
        </div>
        {!demoMode && analyticsRes.status === 'loading' ? (
          <Skeleton className="h-64" />
        ) : !demoMode && (analyticsRes.status === 'error' || analyticsRes.status === 'offline') ? (
          <StateMessage
            kind={analyticsRes.status === 'offline' ? 'offline' : 'error'}
            title="Analytics summary unavailable"
            body={analyticsRes.error?.detail ?? 'The analytics endpoint did not respond.'}
            action={<RetryButton onClick={() => analyticsRes.reload()} />}
          />
        ) : !analytics ? (
          <StateMessage kind="empty" title="No analytics summary available" body="Run ingestion or wait for database records." />
        ) : (
          <div className="anim-stagger grid grid-cols-1 gap-10 lg:grid-cols-2 2xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <div className="lg:col-span-2 2xl:col-span-1">
              <p className="mb-3 text-[13px] font-medium text-ink">Volume trend</p>
              {analytics.timeSeries.length >= 2 ? (
                <TrendChart
                  data={analytics.timeSeries}
                  unit={analytics.provenance === 'simulated' ? 'Simulated bucket' : 'Observations'}
                  caption="Traffic observations over time"
                />
              ) : (
                <div className="rounded-[6px] border border-dashed border-line-strong">
                  <StateMessage
                    compact
                    kind="unavailable"
                    title="Time-series trend unavailable"
                    body={analytics.timeSeriesUnavailableReason ?? 'Insufficient time-series buckets from backend.'}
                  />
                </div>
              )}
            </div>
            <div>
              <p className="mb-3 text-[13px] font-medium text-ink">Camera observations</p>
              {analytics.cameraVolumes.length > 0 ? (
                <BarList
                  unit={analytics.provenance === 'simulated' ? 'Simulated observations' : 'Observations'}
                  onSelect={(k) => go.camera(k)}
                  rows={analytics.cameraVolumes.slice(0, 6).map((cv) => ({
                    key: cv.cameraId,
                    label: <Mono>{cv.cameraId}</Mono>,
                    value: cv.observations,
                  }))}
                />
              ) : (
                <StateMessage compact kind="empty" title="No camera stats" />
              )}
            </div>
            <div>
              <p className="mb-3 text-[13px] font-medium text-ink">Vehicle classes</p>
              {analytics.classMix.length > 0 ? (
                <ClassMix data={analytics.classMix} />
              ) : (
                <div className="rounded-[6px] border border-dashed border-line-strong">
                  <StateMessage
                    compact
                    kind="unavailable"
                    title="Class breakdown unavailable"
                    body="The backend DB aggregation fallback does not yet return vehicle_class_statistics."
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
