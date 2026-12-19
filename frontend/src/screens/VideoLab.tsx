import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CloudUpload, FileVideo, Trash2, Check, RotateCcw, Play, Pause, ArrowRight, History, Plus, Loader2, CircleX, CircleCheck, Clock, Search, AlertCircle,
} from 'lucide-react'
import { camLabel, fmtDuration, type LabRun } from '../data'
import { API_LIMITS, ApiError, adaptVideoJobToLabRun, isAbortError, netraApi, type RawVideoJobResponse } from '../api'
import { demoRuns } from '../demoFixtures'
import type { ScreenProps } from '../nav'
import { Toolbar, Button, Select, Progress, Mono, ConfidenceValue, Tabs, StateMessage, DemoNote, MenuPanel, usePopover, cx, RetryButton } from '../ui'

export type Stage = 'prepare' | 'process' | 'review'
type ItemStatus = 'queued' | 'uploading' | 'processing' | 'done' | 'failed'

export interface QueueItem {
  id: string
  name: string
  sizeMb: number
  camera: string
  status: ItemStatus
  uploadPercent: number | null
  jobId: string | null
  processingStage: string | null
  processingLabel: string | null
  processingPercent: number | null
  error?: string
  runId?: string
}

export interface LabState {
  stage: Stage
  queue: QueueItem[]
  activeRun: string | null
}

export const initialLab: LabState = { stage: 'prepare', queue: [], activeRun: null }

const MAX_MB = API_LIMITS.videoMaxSizeMb
const ALLOWED_EXT_RE = /\.(mp4|avi|mov|mkv)$/i
const MAX_POLL_FAILURES = 3

// Hold live File objects outside serializable React queue state.
const pendingFiles = new Map<string, File>()

type Props = ScreenProps & {
  lab: LabState
  setLab: (u: (s: LabState) => Partial<LabState>) => void
}

function StageNav({ lab, setLab, hasRuns }: Pick<Props, 'lab' | 'setLab'> & { hasRuns: boolean }) {
  const items: { key: Stage; label: string; enabled: boolean }[] = [
    { key: 'prepare', label: 'Prepare', enabled: true },
    { key: 'process', label: 'Process', enabled: lab.queue.some((q) => q.status !== 'queued' || lab.stage === 'process') },
    { key: 'review', label: 'Review', enabled: !!lab.activeRun || hasRuns },
  ]
  const idx = items.findIndex((i) => i.key === lab.stage)
  return (
    <ol className="flex items-center gap-1" aria-label="Video Lab stages">
      {items.map((it, i) => (
        <li key={it.key} className="flex items-center gap-1">
          {i > 0 && <span className="h-px w-5 bg-line-strong" aria-hidden />}
          <button
            type="button"
            disabled={!it.enabled}
            aria-current={lab.stage === it.key ? 'step' : undefined}
            onClick={() => setLab((s) => ({ stage: it.key, activeRun: s.activeRun }))}
            className={cx(
              'inline-flex h-8 items-center gap-2 rounded-[6px] px-2.5 text-[13px] disabled:cursor-not-allowed disabled:opacity-45',
              lab.stage === it.key ? 'bg-ink font-medium text-canvas' : 'text-ink hover:bg-accent-soft/60',
            )}
          >
            <span
              className={cx(
                'flex size-5 items-center justify-center rounded-full font-mono text-[11px]',
                lab.stage === it.key ? 'bg-canvas text-ink' : i < idx && it.enabled ? 'bg-accent text-white' : 'border border-line-strong text-muted',
              )}
            >
              {i < idx && it.enabled ? <Check className="size-3" aria-label="Done" /> : String.fromCharCode(65 + i)}
            </span>
            {it.label}
          </button>
        </li>
      ))}
    </ol>
  )
}

function RunsList({ runs, active, onOpen }: { runs: LabRun[]; active?: string | null; onOpen: (id: string) => void }) {
  if (runs.length === 0) {
    return <p className="px-4 py-6 text-center text-[13px] text-muted">No processed jobs returned by backend.</p>
  }
  return (
    <ul className="divide-y divide-line">
      {runs.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onOpen(r.id)}
            aria-pressed={active === r.id}
            className={cx('grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left', active === r.id ? 'bg-accent-soft' : 'hover:bg-subtle')}
          >
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium text-ink">{r.file}</span>
              <span className="block truncate text-xs text-muted">
                <Mono className="text-xs">{r.camera}</Mono> · {r.status} · {r.vehicles.length} tracks · {r.plates.length} plates
              </span>
            </span>
            <Mono className="text-xs text-muted">{r.processedAt.slice(11, 16) || '—'}</Mono>
          </button>
        </li>
      ))}
    </ul>
  )
}

/* ── A · Prepare ─────────────────────────────────────────────────────────── */
function Prepare({ lab, setLab, shared, runs }: Props & { runs: LabRun[] }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const pending = lab.queue.filter((q) => q.status === 'queued')

  const addFiles = (files: File[]) => {
    const bad: string[] = []
    const items: QueueItem[] = []
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      const mb = f.size / 1048576
      if (!ALLOWED_EXT_RE.test(f.name)) {
        bad.push(`${f.name}: unsupported format (MP4, AVI, MOV, MKV only)`)
        continue
      }
      if (mb > MAX_MB) {
        bad.push(`${f.name}: ${mb.toFixed(1)} MB exceeds ${MAX_MB} MB`)
        continue
      }
      const id = `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`
      pendingFiles.set(id, f)
      items.push({
        id,
        name: f.name,
        sizeMb: mb,
        camera: '',
        status: 'queued',
        uploadPercent: null,
        jobId: null,
        processingStage: null,
        processingLabel: null,
        processingPercent: null,
      })
    }
    setError(bad.length ? bad.join(' · ') : null)
    if (items.length) {
      setLab((s) => ({ queue: [...s.queue.filter((q) => q.status === 'queued'), ...items] }))
    }
  }

  const remove = (id: string) => {
    pendingFiles.delete(id)
    setLab((s) => ({ queue: s.queue.filter((x) => x.id !== id) }))
  }

  const update = (id: string, patch: Partial<QueueItem>) =>
    setLab((s) => ({ queue: s.queue.map((q) => (q.id === id ? { ...q, ...patch } : q)) }))

  const ready =
    !shared.demoMode &&
    pending.length > 0 &&
    pending.every((q) => q.camera && pendingFiles.has(q.id)) &&
    shared.camerasStatus === 'ready'

  return (
    <div className="mx-auto max-w-5xl px-4 pt-10 pb-16 lg:px-6">
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          addFiles(Array.from(e.dataTransfer.files))
        }}
        className={cx(
          'flex flex-col items-center justify-center rounded-[8px] border border-dashed px-6 py-14 text-center transition-colors',
          drag ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface',
        )}
      >
        <CloudUpload className="size-8 text-muted" strokeWidth={1.5} aria-hidden />
        <h1 className="mt-4 text-[22px] font-semibold tracking-tight text-ink">Add recordings to test</h1>
        <p className="mt-1.5 max-w-md text-sm text-muted">
          Drop traffic videos here to submit to <Mono className="text-xs">POST /api/v1/video-testing/jobs</Mono>. MP4, AVI, MOV or MKV, up to {MAX_MB} MB each.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={() => input.current?.click()}>
            <Plus aria-hidden />Choose files
          </Button>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept=".mp4,.avi,.mov,.mkv,video/mp4,video/quicktime,video/x-msvideo"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </div>
      {error && (
        <p role="alert" className="mt-3 flex items-start gap-2 text-[13px] text-err">
          <CircleX className="mt-0.5 size-4 shrink-0" aria-hidden />{error}
        </p>
      )}
      {shared.demoMode && (
        <p className="mt-3 text-xs text-muted">Uploads are disabled while explicit demonstration mode is enabled.</p>
      )}

      <section className="mt-10">
        <div className="mb-3 flex items-end justify-between">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Queue</h2>
            <p className="text-xs text-muted">Associate each recording with the registered camera that captured it.</p>
          </div>
          <span className="text-xs text-muted">{pending.length} recording{pending.length === 1 ? '' : 's'}</span>
        </div>
        {pending.length === 0 ? (
          <p className="rounded-[6px] border border-line bg-surface px-4 py-6 text-center text-[13px] text-muted">No recordings queued.</p>
        ) : (
          <div className="overflow-x-auto rounded-[6px] border border-line bg-surface scrollbar-thin">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Recording</th>
                  <th className="px-3 py-2.5 font-medium">Camera</th>
                  <th className="px-4 py-2.5"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pending.map((q) => (
                  <tr key={q.id}>
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-3">
                        <FileVideo className="size-4 shrink-0 text-accent" aria-hidden />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink">{q.name}</span>
                          <span className="text-xs text-muted">{q.sizeMb.toFixed(1)} MB</span>
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <Select
                        label={`Camera for ${q.name}`}
                        value={q.camera}
                        onChange={(v) => update(q.id, { camera: v })}
                        className="w-72"
                        options={[
                          { value: '', label: shared.cameras.length ? 'Select camera…' : 'Cameras unavailable' },
                          ...shared.cameras.map((c) => ({ value: c.id, label: `${c.id} — ${camLabel(c)}` })),
                        ]}
                      />
                      {!q.camera && <span className="mt-1 block text-xs text-warn">Required</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button size="sm" variant="ghost" aria-label={`Remove ${q.name}`} onClick={() => remove(q.id)}>
                        <Trash2 aria-hidden />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          {pending.length > 0 && !ready && !shared.demoMode && (
            <span className="text-xs text-muted">Select a registered camera for every recording to continue.</span>
          )}
          <Button
            variant="primary"
            size="lg"
            disabled={!ready}
            onClick={() => setLab(() => ({ stage: 'process' }))}
          >
            Upload &amp; process{pending.length ? ` ${pending.length}` : ''}<ArrowRight aria-hidden />
          </Button>
        </div>
      </section>

      <section className="mt-14">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-ink">Previous runs</h2>
          {!shared.demoMode && (
            <Button size="sm" variant="ghost" onClick={shared.refreshAll}>
              <RotateCcw aria-hidden />Refresh
            </Button>
          )}
        </div>
        <div className="rounded-[6px] border border-line bg-surface">
          {!shared.demoMode && (shared.jobsStatus === 'error' || shared.jobsStatus === 'offline') ? (
            <StateMessage
              compact
              kind={shared.jobsStatus === 'offline' ? 'offline' : 'error'}
              title="Jobs unavailable"
              body={shared.jobsError?.detail}
              action={<RetryButton onClick={shared.refreshAll} />}
            />
          ) : (
            <RunsList runs={runs} onOpen={(id) => setLab(() => ({ stage: 'review', activeRun: id }))} />
          )}
        </div>
      </section>
    </div>
  )
}

/* ── B · Process (real XHR upload + real status polling, NO fake timers) ─── */
function Process({ lab, setLab, shared }: Props) {
  const activeIdRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const pollTimerRef = useRef<number | null>(null)
  const pollFailuresRef = useRef(0)

  const clearTimers = () => {
    if (pollTimerRef.current != null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
  }

  useEffect(() => {
    return () => {
      clearTimers()
      activeIdRef.current = null
    }
  }, [])

  // Start the next queued item strictly one-at-a-time (prevents duplicate submissions).
  useEffect(() => {
    if (shared.demoMode) return
    if (activeIdRef.current) return
    const next = lab.queue.find((q) => q.status === 'queued')
    if (!next) return

    const file = pendingFiles.get(next.id)
    if (!file) {
      setLab((s) => ({
        queue: s.queue.map((x) =>
          x.id === next.id ? { ...x, status: 'failed', error: 'File reference is no longer available. Re-add the file.' } : x,
        ),
      }))
      return
    }

    activeIdRef.current = next.id
    const controller = new AbortController()
    abortRef.current = controller
    pollFailuresRef.current = 0

    setLab((s) => ({
      queue: s.queue.map((x) =>
        x.id === next.id ? { ...x, status: 'uploading', uploadPercent: 0, error: undefined } : x,
      ),
    }))

    netraApi
      .uploadVideoJob({
        cameraId: next.camera,
        file,
        signal: controller.signal,
        onUploadProgress: (percent) => {
          setLab((s) => ({
            queue: s.queue.map((x) => (x.id === next.id ? { ...x, uploadPercent: percent } : x)),
          }))
        },
      })
      .then((created) => {
        if (controller.signal.aborted) return
        pendingFiles.delete(next.id)
        setLab((s) => ({
          queue: s.queue.map((x) =>
            x.id === next.id
              ? {
                  ...x,
                  status: 'processing',
                  uploadPercent: 100,
                  jobId: created.job_id,
                  processingStage: created.status,
                  processingLabel: created.message,
                  processingPercent: null, // indeterminate until backend reports > 0
                }
              : x,
          ),
        }))

        const poll = async () => {
          if (controller.signal.aborted) return
          try {
            const job: RawVideoJobResponse = await netraApi.videoJob(created.job_id, controller.signal)
            pollFailuresRef.current = 0
            const rawPct = job.progress_percent
            const determinate = typeof rawPct === 'number' && rawPct > 0 && rawPct <= 100 ? rawPct : null

            if (job.status === 'COMPLETED' || job.status === 'PARTIAL_SUCCESS') {
              clearTimers()
              activeIdRef.current = null
              shared.refreshAll()
              const warningMsg = job.warning ?? job.ingestion_error ?? job.metrics?.db_ingest_error ?? undefined
              setLab((s) => ({
                queue: s.queue.map((x) =>
                  x.id === next.id
                    ? {
                        ...x,
                        status: 'done',
                        processingStage: job.status,
                        processingLabel:
                          job.stage_label ??
                          (job.status === 'PARTIAL_SUCCESS'
                            ? 'Processing completed with warnings.'
                            : 'Processing complete.'),
                        processingPercent: 100,
                        error: warningMsg,
                        runId: job.job_id,
                      }
                    : x,
                ),
              }))
              return
            }

            if (job.status === 'FAILED') {
              clearTimers()
              activeIdRef.current = null
              setLab((s) => ({
                queue: s.queue.map((x) =>
                  x.id === next.id
                    ? {
                        ...x,
                        status: 'failed',
                        processingStage: 'FAILED',
                        processingLabel: job.stage_label ?? 'Processing failed.',
                        processingPercent: null,
                        error: job.error ?? 'Backend reported job failure.',
                      }
                    : x,
                ),
              }))
              return
            }

            setLab((s) => ({
              queue: s.queue.map((x) =>
                x.id === next.id
                  ? {
                      ...x,
                      status: 'processing',
                      processingStage: job.stage ?? job.status,
                      processingLabel: job.stage_label ?? 'Processing on backend…',
                      processingPercent: determinate,
                    }
                  : x,
              ),
            }))
          } catch (err) {
            if (isAbortError(err)) return
            pollFailuresRef.current += 1
            if (pollFailuresRef.current >= MAX_POLL_FAILURES) {
              clearTimers()
              activeIdRef.current = null
              setLab((s) => ({
                queue: s.queue.map((x) =>
                  x.id === next.id
                    ? {
                        ...x,
                        status: 'failed',
                        error: `Stopped polling after ${MAX_POLL_FAILURES} consecutive errors: ${err instanceof ApiError ? err.detail : 'Network error'}`,
                      }
                    : x,
                ),
              }))
            }
          }
        }

        pollTimerRef.current = window.setInterval(poll, 2500)
        void poll()
      })
      .catch((err) => {
        if (isAbortError(err)) return
        clearTimers()
        activeIdRef.current = null
        setLab((s) => ({
          queue: s.queue.map((x) =>
            x.id === next.id
              ? {
                  ...x,
                  status: 'failed',
                  error: err instanceof ApiError ? err.detail : 'Upload failed.',
                }
              : x,
          ),
        }))
      })
  }, [lab.queue, setLab, shared])

  const items = lab.queue
  const done = items.filter((q) => q.status === 'done')
  const active = items.some((q) => q.status === 'uploading' || q.status === 'processing' || q.status === 'queued')

  return (
    <div className="mx-auto max-w-5xl px-4 pt-10 pb-16 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-ink">
            {active ? 'Uploading & processing' : 'Queue finished'}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {done.length} of {items.length} complete. Upload progress and server processing status are tracked separately.
          </p>
        </div>
        {!active && done.length > 0 && (
          <Button variant="primary" onClick={() => setLab(() => ({ stage: 'review', activeRun: done[done.length - 1].runId ?? null }))}>
            Review results<ArrowRight aria-hidden />
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <StateMessage kind="empty" title="Nothing queued" body="Add recordings in Prepare first." action={<Button size="sm" onClick={() => setLab(() => ({ stage: 'prepare' }))}>Go to Prepare</Button>} />
      ) : (
        <ol className="anim-stagger divide-y divide-line rounded-[6px] border border-line bg-surface">
          {items.map((q) => {
            const cam = shared.cameras.find((c) => c.id === q.camera)
            return (
              <li key={q.id} className="grid grid-cols-1 gap-4 px-5 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] md:items-center">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">{q.name}</p>
                  <p className="truncate text-xs text-muted">
                    <Mono className="text-xs">{q.camera}</Mono>{cam ? ` · ${camLabel(cam)}` : ''} · {q.sizeMb.toFixed(1)} MB
                    {q.jobId && <> · <Mono className="text-xs">{q.jobId}</Mono></>}
                  </p>
                </div>
                <div className="min-w-0 space-y-2">
                  {/* Upload progress (always determinate from XHR events) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-muted">
                      <span>Upload</span>
                      <span className="font-mono">{q.uploadPercent != null ? `${q.uploadPercent}%` : q.status === 'queued' ? 'Waiting' : '—'}</span>
                    </div>
                    <Progress
                      label={`${q.name} upload progress`}
                      value={q.uploadPercent ?? 0}
                      tone={q.status === 'failed' && (q.uploadPercent ?? 0) < 100 ? 'err' : q.uploadPercent === 100 ? 'ok' : 'accent'}
                    />
                  </div>
                  {/* Server processing progress (indeterminate unless backend reports > 0) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      {q.status === 'done' ? (
                        <span className={cx('inline-flex items-center gap-1.5 font-medium', q.error ? 'text-warn' : 'text-ok')}>
                          <CircleCheck className="size-3.5" aria-hidden />
                          {q.processingStage === 'PARTIAL_SUCCESS' || q.error ? 'Completed with warning' : 'Processing complete'}
                        </span>
                      ) : q.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-err"><CircleX className="size-3.5" aria-hidden />Failed</span>
                      ) : q.status === 'processing' ? (
                        <span className="inline-flex items-center gap-1.5 text-ink"><Loader2 className="size-3.5 animate-spin text-accent" aria-hidden />{q.processingLabel ?? q.processingStage ?? 'Processing…'}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-muted"><Clock className="size-3.5" aria-hidden />Waiting for upload</span>
                      )}
                      <span className="font-mono text-muted">
                        {q.status === 'done' ? '100%' : q.status === 'processing' ? (q.processingPercent != null ? `${q.processingPercent}%` : 'Indeterminate') : ''}
                      </span>
                    </div>
                    {q.status === 'processing' || q.status === 'done' || q.status === 'failed' ? (
                      <Progress
                        label={`${q.name} processing status`}
                        value={q.status === 'done' ? 100 : q.status === 'failed' ? q.processingPercent ?? 0 : q.processingPercent}
                        tone={q.status === 'failed' ? 'err' : q.status === 'done' ? 'ok' : 'accent'}
                      />
                    ) : null}
                  </div>
                  {q.error && <p role="alert" className="text-xs text-err">{q.error}</p>}
                </div>
                <div className="flex justify-end gap-2">
                  {q.status === 'done' && q.runId && (
                    <Button size="sm" variant="link" onClick={() => setLab(() => ({ stage: 'review', activeRun: q.runId ?? null }))}>
                      Review<ArrowRight aria-hidden />
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

/* ── C · Review (real HTML5 video events, zero simulated timers) ─────────── */
function Review({ lab, setLab, go, shared, runs }: Props & { runs: LabRun[] }) {
  const run = runs.find((r) => r.id === lab.activeRun) ?? runs[0]
  const [tab, setTab] = useState<'vehicles' | 'plates' | 'cameras'>('vehicles')
  const [sel, setSel] = useState<{ kind: 'vehicle' | 'plate'; id: string } | null>(null)
  const [t, setT] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [videoErr, setVideoErr] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const runsMenu = usePopover()

  useEffect(() => {
    setT(0)
    setDuration(0)
    setSel(null)
    setPlaying(false)
    setVideoErr(false)
  }, [run?.id])

  if (!run) {
    return (
      <StateMessage
        kind="empty"
        title="No processed recordings"
        body="Process a recording or start the backend to review completed jobs."
        action={<Button size="sm" onClick={() => setLab(() => ({ stage: 'prepare' }))}>Go to Prepare</Button>}
      />
    )
  }

  const cam = shared.cameras.find((c) => c.id === run.camera)
  const selVehicle = sel?.kind === 'vehicle' ? run.vehicles.find((v) => v.track === sel.id) : undefined
  const selPlate = sel?.kind === 'plate' ? run.plates.find((p) => p.id === sel.id) : undefined

  const togglePlay = () => {
    const v = videoRef.current
    if (!v || !run.videoUrl || videoErr) return
    if (v.paused) v.play().catch(() => setVideoErr(true))
    else v.pause()
  }

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:min-h-0 lg:flex-row">
      <section aria-label="Annotated video" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5 lg:px-6">
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-semibold text-ink">{run.file}</h1>
            <p className="truncate text-xs text-muted">
              <Mono className="text-xs">{run.camera}</Mono>
              {cam ? ` · ${camLabel(cam)}` : ''} · <Mono className="text-xs">{run.id}</Mono> · {run.status}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div ref={runsMenu.ref} className="relative">
              <Button size="sm" aria-haspopup="menu" aria-expanded={runsMenu.open} onClick={() => runsMenu.setOpen((v) => !v)}>
                <History aria-hidden />Previous runs
              </Button>
              {runsMenu.open && (
                <MenuPanel className="top-full right-0 mt-1 w-80 p-0">
                  <RunsList runs={runs} active={run.id} onOpen={(id) => { runsMenu.close(); setLab(() => ({ activeRun: id })) }} />
                </MenuPanel>
              )}
            </div>
            <Button size="sm" variant="primary" onClick={() => setLab(() => ({ stage: 'prepare', queue: [] }))}>
              <Plus aria-hidden />Process another
            </Button>
          </div>
        </div>
        <div className="flex min-h-[300px] flex-1 items-center justify-center overflow-hidden bg-[#0f0f0f] py-3">
          {run.videoUrl && !videoErr ? (
            <video
              ref={videoRef}
              key={run.videoUrl}
              src={run.videoUrl}
              muted
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
              onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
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
            <div className="flex flex-col items-center gap-2 px-6 text-center text-[#b3b3b3]">
              <AlertCircle className="size-5 text-[#ff8a98]" aria-hidden />
              <p className="text-sm font-medium text-white">
                {videoErr ? 'Annotated video failed to load' : 'No video URL available for this job'}
              </p>
              <p className="text-xs">Recorded upload artifacts live in local <Mono className="text-[11px]">runs/video_testing/</Mono> and may not exist in fresh clones.</p>
            </div>
          )}
        </div>
        {/* Real playback controls below video */}
        <div className="border-t border-white/10 bg-[#0f0f0f] px-3 pt-3 pb-2 text-[#e6e6e6]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!run.videoUrl || videoErr}
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={togglePlay}
              className="inline-flex size-8 items-center justify-center rounded-[6px] hover:bg-white/10 disabled:opacity-40"
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(t, duration || 0)}
              disabled={!duration || videoErr}
              onChange={(e) => {
                const next = +e.target.value
                setT(next)
                if (videoRef.current) videoRef.current.currentTime = next
              }}
              aria-label="Seek"
              className="h-1 flex-1 accent-[#e5394f]"
            />
            <Mono className="text-xs text-[#b3b3b3]">
              {fmtDuration(t)} / {duration > 0 ? fmtDuration(duration) : '--:--'}
            </Mono>
          </div>
          <p className="mt-1 px-11 text-[11px] text-[#b3b3b3]">
            Recorded upload, not live · Per-detection timestamps are not returned by <Mono className="text-[11px]">job_state.json</Mono>, so timeline markers are omitted.
          </p>
          {(run.warning || run.metrics?.db_ingest_error) && (
            <p role="alert" className="mt-1 px-11 text-[11px] text-[#ff8a98]">
              Job warning: {run.warning ?? run.metrics?.db_ingest_error}
            </p>
          )}
        </div>
      </section>

      <aside aria-label="Results inspector" className="flex min-h-0 shrink-0 flex-col border-t border-line bg-surface lg:w-[380px] lg:border-t-0 lg:border-l min-[1800px]:w-[440px]">
        <div className="border-b border-line px-4">
          <Tabs
            label="Results"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'vehicles', label: 'Tracks', count: run.vehicles.length },
              { value: 'plates', label: 'Plates', count: run.plates.length },
              { value: 'cameras', label: 'Camera' },
            ]}
          />
        </div>
        <div key={`${run.id}-${tab}`} className="anim-fade min-h-0 flex-1 overflow-y-auto scrollbar-thin">
          {tab === 'vehicles' && (
            run.vehicles.length === 0 ? (
              <StateMessage compact kind="empty" title="No track details returned" />
            ) : (
              <ul className="divide-y divide-line">
                {run.vehicles.map((v) => {
                  const active = sel?.kind === 'vehicle' && sel.id === v.track
                  return (
                    <li key={v.track}>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSel({ kind: 'vehicle', id: v.track })}
                        className={cx('grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-4 py-3 text-left', active ? 'bg-accent-soft' : 'hover:bg-subtle')}
                      >
                        <span className="flex items-baseline gap-2">
                          <Mono className="font-medium text-ink">{v.track}</Mono>
                          <span className="text-[13px] text-ink capitalize">{v.vehicleClass}</span>
                        </span>
                        <Mono className="text-xs text-muted">{v.frameCount != null ? `${v.frameCount} f` : '—'}</Mono>
                        <span className="text-xs text-muted">
                          {v.plate ? <>Plate <Mono className="text-xs text-ink">{v.plate}</Mono> ({v.plateStatus})</> : 'No plate read'}
                          {v.reidCount != null && <> · {v.reidCount} Re-ID samples</>}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )
          )}
          {tab === 'plates' && (
            <>
              <p className="border-b border-line px-4 py-2 text-[11px] text-muted">
                OCR confidence uses the Video Lab pipeline contract (0–1), formatted as a percentage.
              </p>
              {run.plates.length === 0 ? (
                <StateMessage compact kind="empty" title="No plate reads in this job" />
              ) : (
                <ul className="divide-y divide-line">
                  {run.plates.map((p) => {
                    const active = sel?.kind === 'plate' && sel.id === p.id
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSel({ kind: 'plate', id: p.id })}
                          className={cx('grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left', active ? 'bg-accent-soft' : 'hover:bg-subtle')}
                        >
                          <span>
                            <Mono className="block font-medium text-ink">{p.text}</Mono>
                            <span className="text-xs text-muted">Track <Mono className="text-xs">{p.track}</Mono> · {p.plateStatus ?? 'unknown'}</span>
                          </span>
                          <ConfidenceValue c={p.confidence} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}
          {tab === 'cameras' && (
            <div className="space-y-5 p-4 text-[13px]">
              <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-y-2">
                <dt className="text-muted">Camera</dt>
                <dd><button type="button" onClick={() => go.camera(run.camera)} className="text-accent hover:underline"><Mono>{run.camera}</Mono></button></dd>
                <dt className="text-muted">Location</dt>
                <dd className="text-ink">{cam?.location ?? 'Not provided'}</dd>
                <dt className="text-muted">Coordinates</dt>
                <dd>{cam?.coords ? <Mono>{cam.coords[0].toFixed(4)}, {cam.coords[1].toFixed(4)}</Mono> : <span className="text-muted">Not provided</span>}</dd>
                {run.metrics?.pipeline_fps != null && (
                  <>
                    <dt className="text-muted">Pipeline FPS</dt>
                    <dd><Mono>{run.metrics.pipeline_fps}</Mono></dd>
                  </>
                )}
                {run.metrics?.processing_time_sec != null && (
                  <>
                    <dt className="text-muted">Processing time</dt>
                    <dd><Mono>{run.metrics.processing_time_sec}s</Mono></dd>
                  </>
                )}
                {run.metrics?.device && (
                  <>
                    <dt className="text-muted">Device</dt>
                    <dd><Mono>{run.metrics.device}</Mono></dd>
                  </>
                )}
                {run.metrics?.db_ingested_observations != null && (
                  <>
                    <dt className="text-muted">DB observations</dt>
                    <dd><Mono>{run.metrics.db_ingested_observations}</Mono></dd>
                  </>
                )}
              </dl>
            </div>
          )}
        </div>
        <div className="border-t border-line p-3">
          {selVehicle ? (
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 text-[13px]"><Mono className="font-medium">{selVehicle.track}</Mono> · {selVehicle.vehicleClass}</span>
              {selVehicle.plate ? (
                <Button size="sm" onClick={() => go.search(selVehicle.plate!)}>
                  <Search aria-hidden />Search plate
                </Button>
              ) : (
                <span className="text-xs text-muted">No plate text to search</span>
              )}
            </div>
          ) : selPlate ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px]"><Mono className="font-medium">{selPlate.text}</Mono></span>
              <Button size="sm" onClick={() => go.search(selPlate.text)}>
                <Search aria-hidden />Search in Investigate
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted">Select a track or plate to search it in Investigate.</p>
          )}
        </div>
      </aside>
    </div>
  )
}

export default function VideoLab(props: Props) {
  const { lab, setLab, shared } = props
  const runs = useMemo(
    () => (shared.demoMode ? demoRuns : shared.jobs.map(adaptVideoJobToLabRun)),
    [shared.demoMode, shared.jobs],
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <StageNav lab={lab} setLab={setLab} hasRuns={runs.length > 0} />
        {shared.demoMode && <DemoNote className="ml-auto" />}
      </Toolbar>
      <div key={lab.stage} className="anim-page min-h-0 flex-1 overflow-y-auto">
        {lab.stage === 'prepare' ? (
          <Prepare {...props} runs={runs} />
        ) : lab.stage === 'process' ? (
          <Process {...props} />
        ) : (
          <Review {...props} runs={runs} />
        )}
      </div>
    </div>
  )
}
