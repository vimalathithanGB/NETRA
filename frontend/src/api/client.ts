import { API_BASE_URL } from './config'
import type {
  PaginatedResponse,
  RawAnalyticsSummaryResponse,
  RawCameraResponse,
  RawGlobalVehicleResponse,
  RawHealthResponse,
  RawPlateCaptureResponse,
  RawVehicleMatchesResponse,
  RawVehiclePredictionsResponse,
  RawVehicleTrajectoryResponse,
  RawVideoJobCreatedResponse,
  RawVideoJobResponse,
} from './types'

export type ApiErrorKind = 'offline' | 'timeout' | 'http' | 'aborted' | 'invalid'

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status?: number
  readonly url: string
  readonly detail: string

  constructor(kind: ApiErrorKind, detail: string, url: string, status?: number) {
    super(detail)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
    this.url = url
    this.detail = detail
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${normalized}`
}

export function isAbortError(err: unknown): boolean {
  return err instanceof ApiError && err.kind === 'aborted'
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
}

function combineSignals(outer?: AbortSignal, timeoutMs = 15000): { signal: AbortSignal; cleanup: () => void; timedOut: () => boolean } {
  const controller = new AbortController()
  let didTimeout = false

  const onOuterAbort = () => controller.abort()
  if (outer) {
    if (outer.aborted) controller.abort()
    else outer.addEventListener('abort', onOuterAbort, { once: true })
  }

  const timer = window.setTimeout(() => {
    didTimeout = true
    controller.abort()
  }, timeoutMs)

  return {
    signal: controller.signal,
    timedOut: () => didTimeout,
    cleanup: () => {
      window.clearTimeout(timer)
      if (outer) outer.removeEventListener('abort', onOuterAbort)
    },
  }
}

async function extractErrorDetail(res: Response): Promise<string> {
  try {
    const json = await res.json()
    if (json && typeof json.detail === 'string') return json.detail
    if (json && typeof json.error === 'string') return json.error
  } catch {
    // Non-JSON response body
  }
  return `HTTP ${res.status} ${res.statusText || 'Error'}`.trim()
}

/**
 * Central JSON HTTP request wrapper.
 * Throws typed ApiError on every failure; never substitutes demonstration data.
 */
export async function apiFetch<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const url = resolveApiUrl(path)
  const { signal, cleanup, timedOut } = combineSignals(opts.signal, opts.timeoutMs ?? 15000)

  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    let body: BodyInit | undefined
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(opts.body)
    }

    const res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers,
      body,
      signal,
    })

    if (!res.ok) {
      const detail = await extractErrorDetail(res)
      // Vite dev proxy returns 503 when FastAPI backend is unreachable.
      const kind: ApiErrorKind = res.status === 503 ? 'offline' : 'http'
      throw new ApiError(kind, detail, url, res.status)
    }

    try {
      return (await res.json()) as T
    } catch {
      throw new ApiError('invalid', 'Response was not valid JSON.', url, res.status)
    }
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timedOut()) {
        throw new ApiError('timeout', 'Request timed out waiting for the backend.', url)
      }
      throw new ApiError('aborted', 'Request cancelled.', url)
    }
    throw new ApiError(
      'offline',
      err instanceof Error ? err.message : 'Unable to reach NETRA backend.',
      url,
    )
  } finally {
    cleanup()
  }
}

// ── Canonical /api/v1 endpoint functions ──────────────────────────────────
export const netraApi = {
  health: (signal?: AbortSignal) =>
    apiFetch<RawHealthResponse>('/health', { signal, timeoutMs: 6000 }),

  // Note: backend GET /api/v1/cameras auto-seeds defaults if the DB table is empty.
  // See FRONTEND_INTEGRATION_STATUS.md backend blocker BE-AUTO-SEED.
  cameras: (signal?: AbortSignal) =>
    apiFetch<RawCameraResponse[]>('/api/v1/cameras', { signal }),

  vehicles: (params: { search?: string; camera_id?: string; vehicle_class?: string; date_from?: string; date_to?: string; skip?: number; limit?: number } = {}, signal?: AbortSignal) => {
    const qs = new URLSearchParams()
    if (params.search && params.search.trim()) qs.set('search', params.search.trim())
    if (params.camera_id && params.camera_id.trim()) qs.set('camera_id', params.camera_id.trim())
    if (params.vehicle_class && params.vehicle_class.trim()) qs.set('vehicle_class', params.vehicle_class.trim())
    if (params.date_from && params.date_from.trim()) qs.set('date_from', params.date_from.trim())
    if (params.date_to && params.date_to.trim()) qs.set('date_to', params.date_to.trim())
    if (params.skip != null) qs.set('skip', String(params.skip))
    if (params.limit != null) qs.set('limit', String(params.limit))
    const query = qs.toString()
    return apiFetch<RawGlobalVehicleResponse[]>(`/api/v1/vehicles${query ? `?${query}` : ''}`, { signal })
  },

  vehiclesPage: (
    params: { search?: string; camera_id?: string; vehicle_class?: string; date_from?: string; date_to?: string; skip?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) => {
    const qs = new URLSearchParams()
    if (params.search && params.search.trim()) qs.set('search', params.search.trim())
    if (params.camera_id && params.camera_id.trim()) qs.set('camera_id', params.camera_id.trim())
    if (params.vehicle_class && params.vehicle_class.trim()) qs.set('vehicle_class', params.vehicle_class.trim())
    if (params.date_from && params.date_from.trim()) qs.set('date_from', params.date_from.trim())
    if (params.date_to && params.date_to.trim()) qs.set('date_to', params.date_to.trim())
    if (params.skip != null) qs.set('skip', String(params.skip))
    if (params.limit != null) qs.set('limit', String(params.limit))
    qs.set('include_meta', 'true')
    return apiFetch<PaginatedResponse<RawGlobalVehicleResponse>>(`/api/v1/vehicles?${qs.toString()}`, { signal })
  },

  vehicleMatches: async (idOrPlate: string, signal?: AbortSignal): Promise<RawVehicleMatchesResponse | null> => {
    try {
      return await apiFetch<RawVehicleMatchesResponse>(
        `/api/v1/vehicles/${encodeURIComponent(idOrPlate.trim())}/matches`,
        { signal },
      )
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    }
  },

  vehiclePredictions: async (idOrPlate: string, signal?: AbortSignal): Promise<RawVehiclePredictionsResponse | null> => {
    try {
      return await apiFetch<RawVehiclePredictionsResponse>(
        `/api/v1/vehicles/${encodeURIComponent(idOrPlate.trim())}/predictions`,
        { signal },
      )
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    }
  },

  trajectory: async (plateOrId: string, signal?: AbortSignal): Promise<RawVehicleTrajectoryResponse | null> => {
    try {
      return await apiFetch<RawVehicleTrajectoryResponse>(
        `/api/v1/vehicles/${encodeURIComponent(plateOrId.trim())}/trajectory`,
        { signal },
      )
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    }
  },

  plateCaptures: (limit = 100, signal?: AbortSignal) =>
    apiFetch<RawPlateCaptureResponse[]>(`/api/v1/plates/captures?limit=${encodeURIComponent(String(limit))}`, { signal }),

  plateCapturesPage: (
    params: { search?: string; camera_id?: string; vehicle_class?: string; status?: string; date_from?: string; date_to?: string; skip?: number; limit?: number } = {},
    signal?: AbortSignal,
  ) => {
    const qs = new URLSearchParams()
    if (params.search && params.search.trim()) qs.set('search', params.search.trim())
    if (params.camera_id && params.camera_id.trim()) qs.set('camera_id', params.camera_id.trim())
    if (params.vehicle_class && params.vehicle_class.trim()) qs.set('vehicle_class', params.vehicle_class.trim())
    if (params.status && params.status.trim()) qs.set('status', params.status.trim())
    if (params.date_from && params.date_from.trim()) qs.set('date_from', params.date_from.trim())
    if (params.date_to && params.date_to.trim()) qs.set('date_to', params.date_to.trim())
    if (params.skip != null) qs.set('skip', String(params.skip))
    if (params.limit != null) qs.set('limit', String(params.limit))
    qs.set('include_meta', 'true')
    return apiFetch<PaginatedResponse<RawPlateCaptureResponse>>(`/api/v1/plates/captures?${qs.toString()}`, { signal })
  },

  analyticsSummary: (
    paramsOrSignal?: { camera_id?: string; date_from?: string; date_to?: string } | AbortSignal,
    maybeSignal?: AbortSignal,
  ) => {
    const isSignal = paramsOrSignal instanceof AbortSignal
    const params = isSignal ? {} : (paramsOrSignal ?? {})
    const signal = isSignal ? paramsOrSignal : maybeSignal
    const qs = new URLSearchParams()
    if (params.camera_id && params.camera_id.trim() && params.camera_id !== 'all') {
      qs.set('camera_id', params.camera_id.trim())
    }
    if (params.date_from && params.date_from.trim()) qs.set('date_from', params.date_from.trim())
    if (params.date_to && params.date_to.trim()) qs.set('date_to', params.date_to.trim())
    const query = qs.toString()
    return apiFetch<RawAnalyticsSummaryResponse>(`/api/v1/analytics/summary${query ? `?${query}` : ''}`, { signal })
  },

  videoJobs: (signal?: AbortSignal) =>
    apiFetch<RawVideoJobResponse[]>('/api/v1/video-testing/jobs', { signal }),

  videoJob: (jobId: string, signal?: AbortSignal) =>
    apiFetch<RawVideoJobResponse>(`/api/v1/video-testing/jobs/${encodeURIComponent(jobId)}`, { signal }),

  /**
   * Multipart upload via XMLHttpRequest to emit real upload progress (0-100%).
   * Supports AbortSignal cancellation. Never fakes progress.
   */
  uploadVideoJob(args: {
    cameraId: string
    file: File
    onUploadProgress?: (percent: number) => void
    signal?: AbortSignal
  }): Promise<RawVideoJobCreatedResponse> {
    const url = resolveApiUrl('/api/v1/video-testing/jobs')
    const formData = new FormData()
    formData.append('camera_id', args.cameraId)
    formData.append('file', args.file)

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', url, true)

      const onAbort = () => xhr.abort()
      if (args.signal) {
        if (args.signal.aborted) {
          reject(new ApiError('aborted', 'Upload cancelled.', url))
          return
        }
        args.signal.addEventListener('abort', onAbort, { once: true })
      }
      const cleanup = () => {
        if (args.signal) args.signal.removeEventListener('abort', onAbort)
      }

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && args.onUploadProgress) {
          args.onUploadProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)))
        }
      }

      xhr.onload = () => {
        cleanup()
        if (xhr.status === 200 || xhr.status === 201) {
          try {
            resolve(JSON.parse(xhr.responseText) as RawVideoJobCreatedResponse)
          } catch {
            reject(new ApiError('invalid', 'Upload response was not valid JSON.', url, xhr.status))
          }
          return
        }
        let detail = `Upload rejected (HTTP ${xhr.status}).`
        try {
          const parsed = JSON.parse(xhr.responseText)
          if (parsed && typeof parsed.detail === 'string') detail = parsed.detail
        } catch {
          // keep default message
        }
        reject(new ApiError(xhr.status === 503 ? 'offline' : 'http', detail, url, xhr.status))
      }

      xhr.onerror = () => {
        cleanup()
        reject(new ApiError('offline', 'Network error uploading video to backend.', url))
      }

      xhr.onabort = () => {
        cleanup()
        reject(new ApiError('aborted', 'Upload cancelled.', url))
      }

      xhr.send(formData)
    })
  },
}

