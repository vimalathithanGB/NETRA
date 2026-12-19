import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Clock, FileSearch, ImageOff, ChevronLeft, ChevronRight, Info, History, Route as RouteIcon } from 'lucide-react'
import { camLabel, norm, type PlateReading, type ReviewStatus, type Vehicle } from '../data'
import {
  adaptPlateCaptures,
  adaptTrajectoryToGis,
  adaptVehicles,
  netraApi,
  toGisCameras,
  useAsyncResource,
  type GisVehicleDetection,
} from '../api'
import { demoVehicles } from '../demoFixtures'
import type { ScreenProps } from '../nav'
import {
  Toolbar, Tabs, SearchInput, Select, Segmented, Button, Mono, ConfidenceValue, ReviewLabel, reviewMeta, PlateCrop, MapSlot, Drawer, Skeleton, StateMessage, RetryButton, DemoNote, IconButton, cx,
} from '../ui'

export interface InvState {
  tab: 'search' | 'plates'
  query: string | null
  vehicleId: string | null
  obsId: string | null
  camera: string
  cls: string
  dateFrom: string
  dateTo: string
  page: number
  recent: string[]
}

export const initialInv: InvState = {
  tab: 'search',
  query: null,
  vehicleId: null,
  obsId: null,
  camera: 'all',
  cls: 'all',
  dateFrom: '',
  dateTo: '',
  page: 0,
  recent: [],
}

type Props = ScreenProps & {
  inv: InvState
  setInv: (u: Partial<InvState> | ((s: InvState) => Partial<InvState>)) => void
}

function Filters({
  inv,
  setInv,
  cameras,
  classes,
  compact,
}: Pick<Props, 'inv' | 'setInv'> & {
  cameras: string[]
  classes: string[]
  compact?: boolean
}) {
  return (
    <div className={cx('flex flex-wrap items-center gap-2', compact ? '' : 'justify-center')}>
      <label className="flex items-center gap-1.5 text-xs text-muted">
        <span className="sr-only">From date</span>
        <input
          type="date"
          aria-label="From date"
          value={inv.dateFrom}
          onChange={(e) => setInv({ dateFrom: e.target.value, page: 0 })}
          className="h-8 rounded-[6px] border border-line bg-surface px-2 text-xs text-ink"
        />
      </label>
      <label className="flex items-center gap-1.5 text-xs text-muted">
        <span className="sr-only">To date</span>
        <input
          type="date"
          aria-label="To date"
          value={inv.dateTo}
          onChange={(e) => setInv({ dateTo: e.target.value, page: 0 })}
          className="h-8 rounded-[6px] border border-line bg-surface px-2 text-xs text-ink"
        />
      </label>
      <Select
        label="Camera"
        value={inv.camera}
        onChange={(v) => setInv({ camera: v, page: 0 })}
        className="w-36"
        options={[{ value: 'all', label: 'All cameras' }, ...cameras.map((id) => ({ value: id, label: id }))]}
      />
      <Select
        label="Vehicle class"
        value={inv.cls}
        onChange={(v) => setInv({ cls: v, page: 0 })}
        className="w-40"
        options={[{ value: 'all', label: 'All classes' }, ...classes.map((c) => ({ value: c, label: c }))]}
      />
      {(inv.dateFrom || inv.dateTo || inv.camera !== 'all' || inv.cls !== 'all') && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setInv({ dateFrom: '', dateTo: '', camera: 'all', cls: 'all', page: 0 })}
        >
          Reset
        </Button>
      )}
    </div>
  )
}

function VehicleThumb({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-40 w-full' : 'h-10 w-16'
  return (
    <span className={cx('flex shrink-0 flex-col items-center justify-center gap-1 rounded-[4px] border border-dashed border-line-strong bg-subtle text-muted', box)}>
      <ImageOff className="size-4" aria-hidden />
      {size === 'lg' && <span className="text-xs">Vehicle image not available from API</span>}
    </span>
  )
}

/* ── Initial search ──────────────────────────────────────────────────────── */
function SearchStart({ inv, setInv, go, shared }: Props) {
  const [q, setQ] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])

  const cameraIds = useMemo(() => shared.cameras.map((c) => c.id), [shared.cameras])
  const classOptions = useMemo(
    () => Array.from(new Set(shared.plates.map((p) => p.vehicleClass).filter(Boolean))).sort(),
    [shared.plates],
  )

  const submit = (value = q) =>
    setInv((s) => ({
      query: value.trim(),
      recent: value.trim()
        ? [value.trim(), ...s.recent.filter((r) => norm(r) !== norm(value))].slice(0, 6)
        : s.recent,
    }))

  const recentObs = shared.plates.slice(0, 6)

  return (
    <div className="mx-auto max-w-4xl px-4 pt-14 pb-16 lg:pt-20">
      <h1 className="text-center text-[30px] font-semibold tracking-[-0.02em] text-ink">Find a vehicle</h1>
      <p className="mt-2 text-center text-[15px] text-muted">
        Search by number plate or Global Vehicle ID via <Mono className="text-xs">/api/v1/vehicles</Mono>.
      </p>
      <form
        className="mx-auto mt-8 flex max-w-2xl gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <SearchInput
          inputRef={ref}
          size="lg"
          value={q}
          onChange={setQ}
          label="Plate or Global Vehicle ID"
          placeholder="Enter plate or Global Vehicle ID"
          className="flex-1"
          mono
        />
        <Button type="submit" variant="primary" size="lg">Search</Button>
      </form>
      <div className="mt-4">
        <Filters inv={inv} setInv={setInv} cameras={cameraIds} classes={classOptions} />
        <p className="mt-2 text-center text-[11px] text-muted">
          Date, camera, and class filters apply server-side with SQL pagination.
        </p>
      </div>
      <p className="mt-3 text-center">
        <Button variant="link" size="sm" onClick={() => submit('')}>Browse loaded vehicles</Button>
      </p>

      <div className="anim-stagger mt-14 grid grid-cols-1 gap-10 border-t border-line pt-8 md:grid-cols-2">
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-ink">
            <History className="size-4 text-muted" aria-hidden />Recent searches (this session)
          </h2>
          {inv.recent.length === 0 ? (
            <p className="text-[13px] text-muted">No searches yet in this session.</p>
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {inv.recent.map((r) => (
                <li key={r}>
                  <button
                    type="button"
                    onClick={() => submit(r)}
                    className="flex w-full items-center justify-between py-2.5 text-left hover:bg-subtle"
                  >
                    <Mono className="text-ink">{r}</Mono>
                    <ArrowRight className="size-3.5 text-muted" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-ink">
            <Clock className="size-4 text-muted" aria-hidden />Recent plate readings
          </h2>
          {shared.platesStatus === 'loading' ? (
            <Skeleton className="h-40" />
          ) : shared.platesStatus === 'error' || shared.platesStatus === 'offline' ? (
            <StateMessage compact kind={shared.platesStatus === 'offline' ? 'offline' : 'error'} title="Readings unavailable" body={shared.platesError?.detail} />
          ) : recentObs.length === 0 ? (
            <p className="text-[13px] text-muted">No plate readings recorded yet.</p>
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {recentObs.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => go.observation(p.id)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2.5 text-left hover:bg-subtle"
                  >
                    <span className="min-w-0">
                      <Mono className="font-medium text-ink">{p.text}</Mono>{' '}
                      <span className="text-xs text-muted">· {p.camera} · {p.time}</span>
                    </span>
                    <ReviewLabel status={p.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

const VEHICLES_PAGE_SIZE = 25

/* ── Results ─────────────────────────────────────────────────────────────── */
function Results({ inv, setInv, shared, state, vehicles, totalVehicles, vehiclesLoading, vehiclesError, vehiclesStatus, reloadVehicles }: Props & {
  vehicles: Vehicle[]
  totalVehicles: number
  vehiclesLoading: boolean
  vehiclesError: string | null
  vehiclesStatus: 'loading' | 'ready' | 'error' | 'offline'
  reloadVehicles: () => void
}) {
  const [q, setQ] = useState(inv.query ?? '')
  useEffect(() => {
    setQ(inv.query ?? '')
  }, [inv.query])

  const cameraIds = useMemo(() => shared.cameras.map((c) => c.id), [shared.cameras])
  const classOptions = useMemo(() => {
    const base = new Set<string>(['car', 'bus', 'truck', 'motorcycle', 'auto_rickshaw', 'van'])
    for (const v of vehicles) {
      if (v.vehicleClass) base.add(v.vehicleClass)
    }
    return Array.from(base).sort()
  }, [vehicles])

  const totalPages = Math.max(1, Math.ceil(totalVehicles / VEHICLES_PAGE_SIZE))
  const startRow = totalVehicles === 0 ? 0 : inv.page * VEHICLES_PAGE_SIZE + 1
  const endRow = Math.min(totalVehicles, inv.page * VEHICLES_PAGE_SIZE + vehicles.length)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <Button size="sm" variant="ghost" onClick={() => setInv({ query: null, page: 0 })}>
          <ArrowLeft aria-hidden />New search
        </Button>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            setInv((s) => ({
              query: q.trim(),
              page: 0,
              recent: q.trim()
                ? [q.trim(), ...s.recent.filter((r) => norm(r) !== norm(q))].slice(0, 6)
                : s.recent,
            }))
          }}
        >
          <SearchInput value={q} onChange={setQ} label="Plate or Global Vehicle ID" placeholder="Plate or Global Vehicle ID" className="w-64" mono />
          <Button size="sm" type="submit">Search</Button>
        </form>
        <Filters inv={inv} setInv={setInv} cameras={cameraIds} classes={classOptions} compact />
        {shared.demoMode && <DemoNote className="ml-auto" />}
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6">
          <p className="mb-3 text-[13px] text-muted" aria-live="polite">
            {totalVehicles > 0
              ? `Showing ${startRow}–${endRow} of ${totalVehicles} vehicle${totalVehicles === 1 ? '' : 's'}`
              : '0 vehicles found'}
            {inv.query ? <> matching <Mono className="text-ink">{inv.query}</Mono></> : ''}
          </p>
          {vehiclesLoading || (shared.demoMode && state === 'loading') ? (
            <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
          ) : vehiclesStatus === 'error' || vehiclesStatus === 'offline' ? (
            <StateMessage
              kind={vehiclesStatus === 'offline' ? 'offline' : 'error'}
              title="Search is unavailable"
              body={vehiclesError ?? 'The tracking endpoint returned an error.'}
              action={<RetryButton onClick={reloadVehicles} />}
            />
          ) : vehicles.length === 0 ? (
            <StateMessage
              kind="empty"
              title="No vehicles found"
              body="Try another plate or Global Vehicle ID, or reset the camera, class, and date filters."
              action={
                <Button size="sm" onClick={() => setInv({ camera: 'all', cls: 'all', dateFrom: '', dateTo: '', page: 0 })}>
                  Reset filters
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-[6px] border border-line bg-surface scrollbar-thin">
              <table className="w-full min-w-[780px] text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="w-24 px-4 py-2.5 font-medium"><span className="sr-only">Image</span></th>
                    <th className="px-3 py-2.5 font-medium">Plate</th>
                    <th className="px-3 py-2.5 font-medium">Global Vehicle ID</th>
                    <th className="px-3 py-2.5 font-medium">Class</th>
                    <th className="px-3 py-2.5 font-medium">Last camera</th>
                    <th className="px-3 py-2.5 font-medium">Last sighting</th>
                    <th className="px-3 py-2.5 text-right font-medium">Cameras</th>
                    <th className="px-4 py-2.5"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody className="anim-stagger divide-y divide-line">
                  {vehicles.map((v) => {
                    const lastSighting = v.sightings[v.sightings.length - 1]
                    return (
                      <tr key={v.id} className="cursor-pointer hover:bg-subtle" onClick={() => setInv({ vehicleId: v.id })}>
                        <td className="px-4 py-2"><VehicleThumb /></td>
                        <td className="px-3 py-2">{v.plate ? <Mono className="font-medium text-ink">{v.plate}</Mono> : <span className="text-muted">Not read</span>}</td>
                        <td className="px-3 py-2"><Mono className="text-muted">{v.id}</Mono></td>
                        <td className="px-3 py-2 text-ink">{v.vehicleClass}</td>
                        <td className="px-3 py-2"><Mono>{v.lastSeenCam ?? lastSighting?.camera ?? '—'}</Mono></td>
                        <td className="px-3 py-2 whitespace-nowrap"><Mono className="text-muted">{lastSighting?.time ?? 'Not available'}</Mono></td>
                        <td className="px-3 py-2 text-right tabular-nums">{v.cameraCount ?? v.sightings.length}</td>
                        <td className="px-4 py-2 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setInv({ vehicleId: v.id })
                            }}
                            className="font-medium text-accent hover:underline"
                          >
                            Investigate<span className="sr-only"> {v.id}</span>
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[13px] text-muted">
                  <span>{startRow}–{endRow} of {totalVehicles}</span>
                  <span className="flex items-center gap-1">
                    <IconButton label="Previous page" disabled={inv.page === 0} onClick={() => setInv({ page: inv.page - 1 })}><ChevronLeft /></IconButton>
                    <span className="px-1 tabular-nums">{inv.page + 1} / {totalPages}</span>
                    <IconButton label="Next page" disabled={inv.page >= totalPages - 1} onClick={() => setInv({ page: inv.page + 1 })}><ChevronRight /></IconButton>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/* ── Investigation workspace ─────────────────────────────────────────────── */
function Workspace({
  v,
  inv,
  setInv,
  shared,
}: Props & { v: Vehicle }) {
  const { cameras, demoMode } = shared
  const gisCameras = useMemo(() => toGisCameras(cameras), [cameras])
  const camById = useMemo(() => new Map(cameras.map((c) => [c.id, c])), [cameras])

  const queryTerm = v.plate || v.id
  const trajRes = useAsyncResource(
    (signal) => netraApi.trajectory(queryTerm, signal),
    [queryTerm],
    !demoMode,
  )
  const matchesRes = useAsyncResource(
    (signal) => netraApi.vehicleMatches(v.id, signal),
    [v.id],
    !demoMode,
  )
  const predictionsRes = useAsyncResource(
    (signal) => netraApi.vehiclePredictions(v.id, signal),
    [v.id],
    !demoMode,
  )

  const gisTrajectory = useMemo(
    () => (demoMode ? null : adaptTrajectoryToGis(trajRes.data)),
    [demoMode, trajRes.data],
  )

  const [selIdx, setSelIdx] = useState<number>(0)
  const [evidence, setEvidence] = useState(() => window.matchMedia('(min-width: 1280px)').matches)

  const timelineItems = useMemo(() => {
    if (gisTrajectory && gisTrajectory.detections.length > 0) {
      return gisTrajectory.detections.map((d) => ({
        camera: d.cameraId,
        cameraName: d.cameraName,
        time: d.timestamp || 'Not available',
        detection: d as GisVehicleDetection | null,
        confidence: { value: d.confidence, scale: d.confidenceScale ?? 'unverified' as const },
      }))
    }
    return v.sightings.map((s) => ({
      camera: s.camera,
      cameraName: s.cameraName,
      time: s.time || 'Not available',
      detection: null as GisVehicleDetection | null,
      confidence: s.confidence,
    }))
  }, [gisTrajectory, v.sightings])

  useEffect(() => {
    setSelIdx(Math.max(0, timelineItems.length - 1))
  }, [v.id, timelineItems.length])

  const activeItem = timelineItems[selIdx] ?? timelineItems[0] ?? null
  const activeCam = activeItem ? camById.get(activeItem.camera) : undefined

  const autoFitCoords = useMemo<[number, number][] | undefined>(() => {
    if (gisTrajectory && gisTrajectory.detections.length > 0) {
      return gisTrajectory.detections.map((d) => [d.latitude, d.longitude])
    }
    const camCoords = v.sightings
      .map((s) => camById.get(s.camera)?.coords)
      .filter((c): c is [number, number] => c != null)
    return camCoords.length > 0 ? camCoords : undefined
  }, [gisTrajectory, v.sightings, camById])

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:min-h-0">
      <Toolbar>
        <Button size="sm" variant="ghost" onClick={() => setInv({ vehicleId: null })}>
          <ArrowLeft aria-hidden />{inv.query != null ? 'Back to results' : 'Back to search'}
        </Button>
        <span className="h-5 w-px bg-line" aria-hidden />
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="truncate font-mono text-[15px] font-semibold text-ink">{v.plate ?? v.id}</h1>
          {v.plate && <Mono className="truncate text-muted">{v.id}</Mono>}
        </div>
        <div className="ml-auto flex items-center gap-3">
          {demoMode && <DemoNote className="hidden lg:inline-flex" />}
          <Button size="sm" variant={evidence ? 'primary' : 'secondary'} aria-pressed={evidence} onClick={() => setEvidence((x) => !x)}>
            <FileSearch aria-hidden />Evidence
          </Button>
        </div>
      </Toolbar>

      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <aside aria-label="Vehicle summary" className="shrink-0 border-b border-line bg-surface lg:w-72 lg:overflow-y-auto lg:border-r lg:border-b-0 xl:w-80 scrollbar-thin">
          <div className="space-y-5 p-4">
            <VehicleThumb size="lg" />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
              <div>
                <dt className="text-xs text-muted">Plate</dt>
                <dd className="mt-0.5">{v.plate ? <Mono className="text-ink">{v.plate}</Mono> : <span className="text-muted">Not read</span>}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Class</dt>
                <dd className="mt-0.5 text-ink">{v.vehicleClass}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-muted">Global Vehicle ID</dt>
                <dd className="mt-0.5"><Mono className="text-ink">{v.id}</Mono></dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Match score (raw)</dt>
                <dd className="mt-0.5"><ConfidenceValue c={v.matchConfidence} /></dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Cameras</dt>
                <dd className="mt-0.5 text-ink">{v.cameraCount ?? timelineItems.length}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">First camera</dt>
                <dd className="mt-0.5"><Mono>{v.firstSeenCam ?? timelineItems[0]?.camera ?? '—'}</Mono></dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Last camera</dt>
                <dd className="mt-0.5"><Mono>{v.lastSeenCam ?? timelineItems[timelineItems.length - 1]?.camera ?? '—'}</Mono></dd>
              </div>
            </dl>
            <div className="space-y-2 border-t border-line pt-4 text-xs text-muted">
              <p className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-accent" aria-hidden /><span><span className="font-medium text-ink">Observed sighting</span> — recorded at a camera node.</span></p>
              <p className="flex items-center gap-2"><span className="h-0 w-2.5 shrink-0 border-t-2 border-dashed border-muted" aria-hidden /><span><span className="font-medium text-ink">Inferred connection</span> — road path between cameras is not directly observed.</span></p>
              <p className="flex items-start gap-2 pt-1"><Info className="mt-px size-3.5 shrink-0" aria-hidden />Predicted exit corridors are disabled until a real backend prediction read API exists.</p>
            </div>
          </div>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <MapSlot
            className="min-h-[360px] flex-1"
            cameras={gisCameras}
            trajectory={gisTrajectory}
            selectedDetection={activeItem?.detection ?? null}
            selectedCameraId={activeItem?.detection ? null : activeItem?.camera ?? null}
            onSelectDetection={(det) => {
              let idx = timelineItems.findIndex((item) => item.detection === det)
              if (idx < 0) {
                idx = timelineItems.findIndex(
                  (item) => item.detection && item.detection.cameraId === det.cameraId && item.detection.timestamp === det.timestamp,
                )
              }
              if (idx >= 0) {
                setSelIdx(idx)
                setEvidence(true)
              }
            }}
            autoFitCoords={autoFitCoords}
            layerNote={
              !demoMode && trajRes.status === 'loading'
                ? 'Loading trajectory from /api/v1/vehicles/.../trajectory'
                : !demoMode && (trajRes.status === 'error' || trajRes.status === 'offline')
                  ? 'Trajectory request failed'
                  : !gisTrajectory
                    ? 'No trajectory record returned for this vehicle'
                    : undefined
            }
          />
          {/* Sighting timeline */}
          <section aria-label="Camera sighting timeline" className="shrink-0 border-t border-line bg-surface">
            <div className="flex items-center justify-between px-4 pt-3 lg:px-6">
              <h2 className="text-[13px] font-semibold text-ink">Sighting timeline</h2>
              {v.date && <Mono className="text-xs text-muted">{v.date}</Mono>}
            </div>
            {timelineItems.length === 0 ? (
              <p className="px-4 py-4 text-[13px] text-muted lg:px-6">No sighting records returned for this vehicle.</p>
            ) : (
              <ol className="flex items-stretch overflow-x-auto px-4 py-3 lg:px-6 scrollbar-thin">
                {timelineItems.map((x, i) => {
                  const c = camById.get(x.camera)
                  return (
                    <Fragment key={`${x.camera}-${i}`}>
                      {i > 0 && (
                        <li className="flex min-w-28 flex-1 flex-col items-center justify-center px-2">
                          <span className="w-full border-t-2 border-dashed border-line-strong" aria-hidden />
                          <span className="mt-1.5 text-[11px] whitespace-nowrap text-muted">Inferred link</span>
                        </li>
                      )}
                      <li className="shrink-0">
                        <button
                          type="button"
                          aria-pressed={selIdx === i}
                          onClick={() => {
                            setSelIdx(i)
                            setEvidence(true)
                          }}
                          className={cx(
                            'lift flex w-48 flex-col gap-0.5 rounded-[6px] border px-3 py-2 text-left',
                            selIdx === i ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong hover:bg-subtle',
                          )}
                        >
                          <span className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-accent">
                              <span className="size-2 rounded-full bg-accent" aria-hidden />Observed
                            </span>
                            <Mono className="text-xs text-ink">{x.time}</Mono>
                          </span>
                          <Mono className="font-medium text-ink">{x.camera}</Mono>
                          <span className="truncate text-xs text-muted">{c ? camLabel(c) : x.cameraName ?? 'Unknown camera'}</span>
                        </button>
                      </li>
                    </Fragment>
                  )
                })}
              </ol>
            )}
          </section>
        </div>

        <Drawer
          open={evidence && activeItem != null}
          onClose={() => setEvidence(false)}
          label="Evidence"
          width="w-[360px]"
          title="Evidence"
          subtitle={activeItem && <><Mono className="text-xs">{activeItem.camera}</Mono> · <Mono className="text-xs">{activeItem.time}</Mono></>}
        >
          {activeItem && (
            <div key={selIdx} className="anim-fade space-y-5 p-4">
              <section>
                <h3 className="mb-2 text-xs font-medium text-muted">Source frame</h3>
                <div className="flex h-36 items-center justify-center rounded-[4px] border border-dashed border-line-strong bg-subtle">
                  <span className="flex flex-col items-center gap-1 text-xs text-muted">
                    <ImageOff className="size-4" aria-hidden />Source frame not exposed by backend API
                  </span>
                </div>
              </section>
              <section>
                <h3 className="mb-2 text-xs font-medium text-muted">Plate reading</h3>
                {v.plate ? (
                  <div className="space-y-2">
                    <div className="flex h-20 items-center justify-center rounded-[4px] border border-line bg-subtle">
                      <PlateCrop text={v.plate} size="lg" />
                    </div>
                    <p className="text-[11px] text-muted">Typographic OCR text — plate crop image endpoint is not implemented.</p>
                  </div>
                ) : (
                  <p className="rounded-[4px] border border-dashed border-line-strong px-3 py-4 text-center text-xs text-muted">
                    No plate text linked to this vehicle.
                  </p>
                )}
              </section>
              <section>
                <h3 className="mb-2 text-xs font-medium text-muted">Cross-camera matches</h3>
                {matchesRes.status === 'loading' ? (
                  <Skeleton className="h-16" />
                ) : matchesRes.status === 'error' || matchesRes.status === 'offline' ? (
                  <p className="text-xs text-muted">Cross-camera matches unavailable ({matchesRes.error?.detail ?? 'API error'}).</p>
                ) : matchesRes.data && matchesRes.data.matches.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted">
                      {matchesRes.data.matches.filter((m) => m.matched).length} accepted / {matchesRes.data.matches.length} recorded · origin:{' '}
                      <Mono className="text-[11px] text-ink">{matchesRes.data.data_origin}</Mono>
                    </p>
                    <ul className="divide-y divide-line rounded-[4px] border border-line bg-subtle/40 text-xs">
                      {matchesRes.data.matches.slice(0, 6).map((m) => (
                        <li key={m.id} className="px-2.5 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <Mono className="font-medium text-ink">
                              {m.camera_a}#{m.track_a} ↔ {m.camera_b}#{m.track_b}
                            </Mono>
                            <span className={cx('rounded px-1.5 py-0.5 text-[11px]', m.matched ? 'bg-accent-soft text-accent' : 'bg-subtle text-muted')}>
                              {m.matched ? 'Matched' : 'Rejected'}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted">
                            <span>Score: {m.match_score != null ? m.match_score.toFixed(3) : '—'}</span>
                            <span>Re-ID: {m.reid_similarity != null ? m.reid_similarity.toFixed(3) : '—'}</span>
                            {m.available_evidence.length > 0 && <span>Evidence: {m.available_evidence.join(', ')}</span>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="rounded-[4px] border border-dashed border-line-strong px-3 py-3 text-xs text-muted">
                    No cross-camera match rows recorded for this vehicle.
                  </p>
                )}
              </section>
              <section>
                <h3 className="mb-2 text-xs font-medium text-muted">Route predictions</h3>
                {predictionsRes.status === 'loading' ? (
                  <Skeleton className="h-14" />
                ) : predictionsRes.data && predictionsRes.data.prediction_available && predictionsRes.data.predictions.length > 0 ? (
                  <div className="rounded-[4px] border border-line bg-subtle/40 px-2.5 py-2 text-xs">
                    <div className="flex items-center justify-between text-ink">
                      <span>From <Mono>{predictionsRes.data.current_camera ?? '—'}</Mono></span>
                      <span className="text-[11px] text-muted">Estimated (DB)</span>
                    </div>
                    <ul className="mt-1.5 space-y-1">
                      {predictionsRes.data.predictions.map((nxt) => (
                        <li key={nxt.camera_id} className="flex items-center justify-between text-[11px]">
                          <Mono className="text-ink">{nxt.camera_id}</Mono>
                          <span className="tabular-nums text-muted">{Math.round(nxt.probability * 100)}%</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="rounded-[4px] border border-dashed border-line-strong px-3 py-3 text-xs text-muted">
                    No stored route predictions for this vehicle.
                  </p>
                )}
              </section>
            </div>
          )}
        </Drawer>
      </div>
    </div>
  )
}

/* ── Plate observations ──────────────────────────────────────────────────── */
const PAGE = 10
function PlateObservations({ inv, setInv, go, shared }: Props) {
  const { plates: demoPlates, cameras, demoMode } = shared
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'all' | ReviewStatus>('all')
  const [page, setPage] = useState(0)

  useEffect(() => setPage(0), [q, status, inv.camera, inv.cls, inv.dateFrom, inv.dateTo])

  const platesPageRes = useAsyncResource(
    (signal) =>
      netraApi.plateCapturesPage(
        {
          search: q.trim() || undefined,
          camera_id: inv.camera !== 'all' ? inv.camera : undefined,
          vehicle_class: inv.cls !== 'all' ? inv.cls : undefined,
          status: status !== 'all' ? status : undefined,
          date_from: inv.dateFrom || undefined,
          date_to: inv.dateTo || undefined,
          skip: page * PAGE,
          limit: PAGE,
        },
        signal,
      ),
    [q, status, inv.camera, inv.cls, inv.dateFrom, inv.dateTo, page],
    !demoMode,
  )

  const livePlates = useMemo(
    () => (platesPageRes.data ? adaptPlateCaptures(platesPageRes.data.items) : []),
    [platesPageRes.data],
  )
  const plates = demoMode ? demoPlates : livePlates
  const platesStatus = demoMode ? 'ready' : platesPageRes.status
  const platesError = platesPageRes.error

  const cameraIds = useMemo(() => cameras.map((c) => c.id), [cameras])
  const classOptions = useMemo(() => {
    const base = new Set<string>(['car', 'bus', 'truck', 'motorcycle', 'auto_rickshaw', 'van'])
    for (const p of plates) {
      if (p.vehicleClass) base.add(p.vehicleClass)
    }
    return Array.from(base).sort()
  }, [plates])

  const demoFiltered = useMemo(
    () =>
      demoPlates.filter(
        (p) =>
          (status === 'all' || p.status === status) &&
          (inv.camera === 'all' || p.camera === inv.camera) &&
          (inv.cls === 'all' || p.vehicleClass === inv.cls) &&
          norm(p.text).includes(norm(q)),
      ),
    [demoPlates, q, status, inv.camera, inv.cls],
  )

  const total = demoMode ? demoFiltered.length : (platesPageRes.data?.total ?? 0)
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const view = demoMode ? demoFiltered.slice(page * PAGE, page * PAGE + PAGE) : livePlates
  const sel: PlateReading | undefined = inv.obsId ? plates.find((p) => p.id === inv.obsId) : undefined

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <SearchInput value={q} onChange={setQ} label="Search plate text" placeholder="Search plates" className="w-56" mono />
        <Segmented
          size="sm"
          label="Review status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'All' },
            { value: 'tentative', label: 'Tentative' },
            { value: 'review', label: 'Needs review' },
          ]}
        />
        <Filters inv={inv} setInv={setInv} cameras={cameraIds} classes={classOptions} compact />
        {shared.demoMode && <DemoNote className="ml-auto" />}
      </Toolbar>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto scrollbar-thin">
          <div className="px-4 py-5 lg:px-6">
            <p className="mb-3 flex items-start gap-2 text-xs text-muted">
              <Info className="mt-px size-3.5 shrink-0" aria-hidden />
              Server-side filtered &amp; paginated via <Mono className="text-[11px]">/api/v1/plates/captures</Mono> (total: {total}). OCR confidence is shown raw because legacy DB rows mix 0–1 and 0–100 floats. No VAHAN or registry verification exists.
            </p>
            {platesStatus === 'loading' ? (
              <div className="space-y-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-11" />)}</div>
            ) : platesStatus === 'error' || platesStatus === 'offline' ? (
              <StateMessage
                kind={platesStatus === 'offline' ? 'offline' : 'error'}
                title="Plate observations could not be loaded"
                body={platesError?.detail}
                action={<RetryButton onClick={() => platesPageRes.reload()} />}
              />
            ) : view.length === 0 ? (
              <StateMessage
                kind="empty"
                title={total === 0 ? 'No plate observations match' : 'No readings on this page'}
                body="Adjust the search or SQL filters, or reset filters."
              />
            ) : (
              <div className="rounded-[6px] border border-line bg-surface">
                <div className="overflow-x-auto scrollbar-thin">
                  <table className="w-full min-w-[900px] text-[13px]">
                    <thead>
                      <tr className="border-b border-line text-left text-xs text-muted">
                        <th className="px-4 py-2.5 font-medium">Text</th>
                        <th className="px-3 py-2.5 font-medium">Recognised text</th>
                        <th className="px-3 py-2.5 font-medium">Class</th>
                        <th className="px-3 py-2.5 font-medium">Camera</th>
                        <th className="px-3 py-2.5 font-medium">Time (raw from API)</th>
                        <th className="px-3 py-2.5 text-right font-medium">OCR confidence (raw)</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {view.map((p) => (
                        <tr
                          key={p.id}
                          tabIndex={0}
                          aria-selected={inv.obsId === p.id}
                          onClick={() => setInv({ obsId: p.id })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setInv({ obsId: p.id })
                            }
                          }}
                          className={cx('cursor-pointer', inv.obsId === p.id ? 'bg-accent-soft' : 'hover:bg-subtle')}
                        >
                          <td className="px-4 py-2"><PlateCrop text={p.text} size="sm" /></td>
                          <td className="px-3 py-2"><Mono className="font-medium text-ink">{p.text}</Mono></td>
                          <td className="px-3 py-2 text-ink">{p.vehicleClass}</td>
                          <td className="px-3 py-2"><Mono className="text-muted">{p.camera}</Mono></td>
                          <td className="px-3 py-2 whitespace-nowrap"><Mono className="text-muted">{p.time}</Mono></td>
                          <td className="px-3 py-2 text-right"><ConfidenceValue c={p.confidence} /></td>
                          <td className="px-4 py-2"><ReviewLabel status={p.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[13px] text-muted">
                  <span>{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} of {total}</span>
                  <span className="flex items-center gap-1">
                    <IconButton label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft /></IconButton>
                    <span className="px-1 tabular-nums">{page + 1} / {pages}</span>
                    <IconButton label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}><ChevronRight /></IconButton>
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        <Drawer
          open={!!sel && platesStatus === 'ready'}
          onClose={() => setInv({ obsId: null })}
          label="Inspect reading"
          width="w-[380px]"
          title="Reading details"
          subtitle={sel && <Mono className="text-xs">{sel.id}</Mono>}
          footer={
            sel && (
              <p className="text-xs text-muted">
                Manual review persistence (confirm / flag / reset) is not implemented in the backend API yet.
              </p>
            )
          }
        >
          {sel && (
            <div key={sel.id} className="anim-fade space-y-5 p-4">
              <div className="flex h-24 items-center justify-center rounded-[4px] border border-line bg-subtle">
                <PlateCrop text={sel.text} size="lg" />
              </div>
              <p className="-mt-3 text-center text-[11px] text-muted">Typographic render — no plate crop image URL is returned by the backend.</p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
                <div className="col-span-2">
                  <dt className="text-xs text-muted">Recognised text</dt>
                  <dd className="mt-0.5 font-mono text-xl font-semibold tracking-wide text-ink">{sel.text}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">OCR confidence (raw)</dt>
                  <dd className="mt-0.5"><ConfidenceValue c={sel.confidence} /></dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Mapped status</dt>
                  <dd className="mt-0.5"><ReviewLabel status={sel.status} /></dd>
                </div>
                <p className="col-span-2 text-xs text-muted">{reviewMeta[sel.status].help}</p>
              </dl>
              {sel.legacyLabel === 'Verified' && (
                <p className="rounded-[4px] border border-[#5a1a22] bg-warn-soft px-3 py-2 text-xs leading-relaxed text-warn">
                  Backend returned “Verified”, which only reflects OCR consensus (<Mono className="text-[11px]">plate_status == &quot;stable&quot;</Mono>). No VAHAN or human verification exists, so it is displayed as Tentative.
                </p>
              )}
              <section className="border-t border-line pt-4">
                <dl className="grid grid-cols-2 gap-3 text-[13px]">
                  <div>
                    <dt className="text-xs text-muted">Camera</dt>
                    <dd className="mt-0.5">
                      <button type="button" onClick={() => go.camera(sel.camera)} className="text-accent hover:underline">
                        <Mono>{sel.camera}</Mono>
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Class</dt>
                    <dd className="mt-0.5 text-ink">{sel.vehicleClass}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs text-muted">Timestamp (raw)</dt>
                    <dd className="mt-0.5"><Mono>{sel.time}</Mono></dd>
                  </div>
                </dl>
                <div className="mt-4">
                  <Button size="sm" className="w-full" onClick={() => go.search(sel.text)}>
                    <RouteIcon aria-hidden />Search <Mono className="text-xs">{sel.text}</Mono> in vehicles
                  </Button>
                </div>
              </section>
            </div>
          )}
        </Drawer>
      </div>
    </div>
  )
}

export default function Investigate(props: Props) {
  const { inv, setInv, shared } = props
  const shouldFetchVehicles = inv.tab === 'search' && (inv.query != null || inv.vehicleId != null)
  const vehiclesRes = useAsyncResource(
    (signal) =>
      netraApi.vehiclesPage(
        {
          search: inv.query || undefined,
          camera_id: inv.camera !== 'all' ? inv.camera : undefined,
          vehicle_class: inv.cls !== 'all' ? inv.cls : undefined,
          date_from: inv.dateFrom || undefined,
          date_to: inv.dateTo || undefined,
          skip: inv.page * VEHICLES_PAGE_SIZE,
          limit: VEHICLES_PAGE_SIZE,
        },
        signal,
      ),
    [inv.query, inv.camera, inv.cls, inv.dateFrom, inv.dateTo, inv.page],
    !shared.demoMode && shouldFetchVehicles,
  )

  const vehicles = useMemo(() => {
    if (shared.demoMode) return demoVehicles
    if (!vehiclesRes.data) return []
    return adaptVehicles(vehiclesRes.data.items)
  }, [shared.demoMode, vehiclesRes.data])

  const totalVehicles = shared.demoMode ? demoVehicles.length : (vehiclesRes.data?.total ?? 0)
  const selectedVehicle = inv.vehicleId ? vehicles.find((v) => v.id === inv.vehicleId) : undefined

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line bg-surface px-4 lg:px-6">
        <Tabs
          label="Investigate"
          value={inv.tab}
          onChange={(t) => setInv({ tab: t })}
          tabs={[
            { value: 'search', label: 'Vehicle journeys' },
            { value: 'plates', label: 'Plate observations', count: shared.plates.length },
          ]}
        />
      </div>
      <div
        key={inv.tab === 'plates' ? 'plates' : selectedVehicle ? `w-${selectedVehicle.id}` : inv.query != null ? 'results' : 'search'}
        className="anim-page min-h-0 flex-1 overflow-y-auto"
      >
        {inv.tab === 'plates' ? (
          <PlateObservations {...props} />
        ) : selectedVehicle ? (
          <Workspace {...props} v={selectedVehicle} />
        ) : inv.query != null ? (
          <Results
            {...props}
            vehicles={vehicles}
            totalVehicles={totalVehicles}
            vehiclesLoading={!shared.demoMode && vehiclesRes.status === 'loading'}
            vehiclesError={vehiclesRes.error?.detail ?? null}
            vehiclesStatus={shared.demoMode ? 'ready' : vehiclesRes.status}
            reloadVehicles={() => vehiclesRes.reload()}
          />
        ) : (
          <SearchStart {...props} />
        )}
      </div>
    </div>
  )
}
