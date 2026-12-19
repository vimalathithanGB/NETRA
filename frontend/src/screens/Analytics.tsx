import { useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { camLabel } from '../data'
import { adaptAnalyticsSummary, netraApi, toGisCameras, useAsyncResource } from '../api'
import { demoAnalytics } from '../demoFixtures'
import type { ScreenProps } from '../nav'
import { Toolbar, Select, DemoNote, Mono, MapSlot, Skeleton, StateMessage, RetryButton, Button, CountUp } from '../ui'
import { TrendChart, BarList, ClassMix } from '../charts'

function Block({ title, meta, children, className }: { title: string; meta?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="mb-4 border-t border-ink pt-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {meta && <p className="mt-0.5 text-xs text-muted">{meta}</p>}
      </div>
      {children}
    </section>
  )
}

export default function Analytics({ state, go, shared }: ScreenProps) {
  const { cameras, demoMode } = shared
  const [cam, setCam] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  const res = useAsyncResource(
    (signal) =>
      netraApi.analyticsSummary(
        {
          camera_id: cam !== 'all' ? cam : undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
        },
        signal,
      ),
    [cam, dateFrom, dateTo],
    !demoMode,
  )

  const analytics = useMemo(() => {
    if (demoMode) return state === 'empty' ? null : demoAnalytics
    if (!res.data) return null
    return adaptAnalyticsSummary(res.data)
  }, [demoMode, res.data, state])

  const gisCameras = useMemo(() => toGisCameras(cameras), [cameras])
  const selectedCamVol = useMemo(
    () => (cam === 'all' ? null : analytics?.cameraVolumes.find((c) => c.cameraId === cam) ?? null),
    [cam, analytics],
  )

  const loading = demoMode ? state === 'loading' : res.status === 'loading'
  const errKind = !demoMode && (res.status === 'offline' || res.status === 'error') ? res.status : demoMode && state === 'error' ? 'error' : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <Select
          label="Camera"
          value={cam}
          onChange={setCam}
          className="w-60"
          options={[
            { value: 'all', label: 'All cameras' },
            ...cameras.map((found) => ({
              value: found.id,
              label: `${found.id} — ${camLabel(found)}`,
            })),
          ]}
        />
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <span className="sr-only">From date</span>
          <input
            type="date"
            aria-label="From date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-8 rounded-[6px] border border-line bg-surface px-2 text-xs text-ink"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <span className="sr-only">To date</span>
          <input
            type="date"
            aria-label="To date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="h-8 rounded-[6px] border border-line bg-surface px-2 text-xs text-ink"
          />
        </label>
        {(cam !== 'all' || dateFrom || dateTo) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setCam('all')
              setDateFrom('')
              setDateTo('')
            }}
          >
            Clear filters
          </Button>
        )}
        {demoMode && <DemoNote className="ml-auto" />}
      </Toolbar>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <div className="anim-stagger mx-auto max-w-[1680px] px-4 pt-8 pb-14 lg:px-8">
          {(analytics?.dataOrigin === 'simulated' || analytics?.dataOrigin === 'mixed') && (
            <div
              role="status"
              className="mb-8 flex items-start gap-3 rounded-[6px] border border-[#5a1a22] bg-warn-soft px-4 py-3 text-[13px] text-warn"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div>
                <p className="font-semibold">
                  {analytics.dataOrigin === 'simulated'
                    ? `Simulated analytics dataset (${analytics.datasetType})`
                    : `Mixed / unverified data origin (${analytics.storageSource})`}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-ink/90">
                  {analytics.provenanceNote ??
                    'Records include simulated or unlabelled entries without verified real-world origin metadata. Do not treat simulated flow rates or synthetic timestamps as measured traffic.'}
                </p>
              </div>
            </div>
          )}

          {errKind ? (
            <StateMessage
              kind={errKind === 'offline' ? 'offline' : 'error'}
              title="Analytics unavailable"
              body={res.error?.detail ?? 'The analytics service returned an error.'}
              action={<RetryButton onClick={() => res.reload()} />}
            />
          ) : loading ? (
            <Skeleton className="h-80" />
          ) : !analytics ? (
            <StateMessage kind="empty" title="No analytics data available" body="Analytics appear once database records or summary checkpoints exist." />
          ) : (
            <>
              <Block
                title="Traffic summary"
                meta={`Storage: ${analytics.storageSource} · Origin: ${analytics.dataOrigin} (${analytics.datasetType}) · ${cam === 'all' ? 'all cameras' : cam}`}
              >
                <div className="grid grid-cols-1 gap-8 xl:grid-cols-[240px_minmax(0,1fr)]">
                  <dl className="grid grid-cols-2 gap-4 xl:grid-cols-1 xl:content-start xl:gap-5">
                    <div>
                      <dt className="text-xs text-muted">{cam === 'all' ? 'Distinct global vehicles' : `${cam} observations`}</dt>
                      <dd className="mt-1 text-[28px] leading-8 font-semibold tracking-tight tabular-nums">
                        {cam === 'all'
                          ? analytics.totalGlobalVehicles != null
                            ? <CountUp value={analytics.totalGlobalVehicles} />
                            : '—'
                          : selectedCamVol
                            ? <CountUp value={selectedCamVol.observations} />
                            : 0}
                      </dd>
                    </div>
                    {cam === 'all' && analytics.totalObservations != null && (
                      <div>
                        <dt className="text-xs text-muted">Total camera observations</dt>
                        <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">
                          <CountUp value={analytics.totalObservations} />
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-xs text-muted">
                        {cam === 'all' ? 'Multi-camera vehicles' : `${cam} unique vehicles`}
                      </dt>
                      <dd className="mt-1 text-[28px] leading-8 font-semibold tracking-tight text-accent tabular-nums">
                        {cam === 'all'
                          ? analytics.multiCameraVehicles != null
                            ? <CountUp value={analytics.multiCameraVehicles} />
                            : '—'
                          : selectedCamVol?.uniqueVehicles != null
                            ? <CountUp value={selectedCamVol.uniqueVehicles} />
                            : '—'}
                      </dd>
                    </div>
                    {selectedCamVol?.simulatedFlowVph != null && (
                      <div>
                        <dt className="text-xs text-muted">Extrapolated flow (simulated)</dt>
                        <dd className="mt-1 font-mono text-lg text-warn tabular-nums">
                          {selectedCamVol.simulatedFlowVph.toLocaleString('en-IN')} vph
                        </dd>
                        {selectedCamVol.durationSec != null && (
                          <dd className="text-xs text-muted">from {selectedCamVol.durationSec}s window</dd>
                        )}
                      </div>
                    )}
                  </dl>
                  <div>
                    {analytics.timeSeries.length >= 2 ? (
                      <TrendChart
                        data={analytics.timeSeries}
                        unit={analytics.provenance === 'simulated' ? 'Simulated buckets' : 'Observations'}
                        caption="Traffic volume over time"
                      />
                    ) : (
                      <div className="rounded-[6px] border border-dashed border-line-strong">
                        <StateMessage
                          kind="unavailable"
                          title="Time-series chart unavailable"
                          body={analytics.timeSeriesUnavailableReason ?? 'Backend returned insufficient time-series buckets.'}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </Block>

              <div className="mt-12 grid grid-cols-1 gap-12 lg:grid-cols-2">
                <Block title="Vehicle classes" meta={analytics.provenance === 'simulated' ? 'Simulated class counts' : 'Share of observed vehicles'}>
                  {analytics.classMix.length > 0 ? (
                    <ClassMix data={analytics.classMix} />
                  ) : (
                    <div className="rounded-[6px] border border-dashed border-line-strong">
                      <StateMessage
                        compact
                        kind="unavailable"
                        title="Not available in current backend response"
                        body="The DB aggregation fallback of /api/v1/analytics/summary does not return vehicle_class_statistics."
                      />
                    </div>
                  )}
                </Block>

                <Block title="Camera comparison" meta="Observations per camera · select a bar to inspect">
                  {analytics.cameraVolumes.length === 0 ? (
                    <StateMessage compact kind="empty" title="No camera observation counts" />
                  ) : (
                    <BarList
                      unit={analytics.provenance === 'simulated' ? 'Simulated observations' : 'Observations'}
                      selected={cam}
                      onSelect={(k) => setCam(k === cam ? 'all' : k)}
                      rows={analytics.cameraVolumes.map((cv) => ({
                        key: cv.cameraId,
                        label: <Mono>{cv.cameraId}</Mono>,
                        value: cv.observations,
                      }))}
                    />
                  )}
                </Block>
              </div>

              <div className="mt-12 grid grid-cols-1 gap-12 lg:grid-cols-2">
                <Block
                  title="Origin–destination matrix"
                  meta={analytics.provenance === 'simulated' ? 'Simulated transitions — not validated real-world trips' : 'Vehicle trips between camera pairs'}
                >
                  {analytics.odMatrix && analytics.odMatrix.totalTrips > 0 ? (
                    <div className="overflow-x-auto rounded-[6px] border border-line bg-surface scrollbar-thin">
                      <table className="w-full text-[13px]">
                        <thead>
                          <tr className="border-b border-line text-left text-xs text-muted">
                            <th className="px-3 py-2 font-medium">From \ To</th>
                            {analytics.odMatrix.cameras.map((c) => (
                              <th key={c} className="px-3 py-2 text-right font-mono font-medium">{c}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {analytics.odMatrix.cameras.map((from) => (
                            <tr key={from}>
                              <td className="px-3 py-2 font-mono font-medium text-ink">{from}</td>
                              {analytics.odMatrix!.cameras.map((to) => {
                                const val = analytics.odMatrix!.matrix[from]?.[to] ?? 0
                                return (
                                  <td key={to} className="px-3 py-2 text-right font-mono tabular-nums text-muted">
                                    {val > 0 ? <span className="text-ink">{val}</span> : '0'}
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="border-t border-line px-3 py-2 text-xs text-muted">
                        Total trips: <Mono className="text-ink">{analytics.odMatrix.totalTrips}</Mono>
                        {analytics.provenance === 'simulated' && ' · Simulated artifact'}
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-[6px] border border-dashed border-line-strong">
                      <StateMessage
                        kind="unavailable"
                        title="No OD trips available"
                        body="Validated cross-camera journeys are required before displaying origin–destination flows."
                      />
                    </div>
                  )}
                </Block>

                <Block title="Density map" meta="Camera coordinates on the preserved MapLibre map">
                  <MapSlot
                    className="h-80 rounded-[6px] border border-line"
                    cameras={gisCameras}
                    layerNote="Heatmap layer is not yet implemented in MapLibreTrackingMap"
                  />
                  <p className="mt-2 text-xs text-muted">
                    Showing configured cameras only. A density heatmap layer is blocked pending backend live-aggregation cleanup and map layer addition.{' '}
                    <button type="button" onClick={() => go.route('monitor')} className="text-accent hover:underline">
                      Open camera map
                    </button>
                  </p>
                </Block>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
