import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, isAbortError } from './client'

export type LoadStatus = 'loading' | 'ready' | 'error' | 'offline'

export interface ResourceState<T> {
  status: LoadStatus
  data: T | null
  error: ApiError | null
  updatedAt: Date | null
  reload: () => void
}

/**
 * Loads an async resource with automatic AbortController cancellation on unmount
 * or dependency change. Never swallows errors into empty/demo fallbacks.
 */
export function useAsyncResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
  enabled = true,
): ResourceState<T> {
  const [status, setStatus] = useState<LoadStatus>(enabled ? 'loading' : 'ready')
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [tick, setTick] = useState(0)
  const seqRef = useRef(0)

  const reload = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const seq = ++seqRef.current
    setStatus('loading')
    setError(null)

    fetcher(controller.signal)
      .then((result) => {
        if (seq !== seqRef.current || controller.signal.aborted) return
        setData(result)
        setError(null)
        setUpdatedAt(new Date())
        setStatus('ready')
      })
      .catch((err) => {
        if (seq !== seqRef.current || isAbortError(err) || controller.signal.aborted) return
        const apiErr =
          err instanceof ApiError
            ? err
            : new ApiError('offline', err instanceof Error ? err.message : 'Request failed.', '')
        setError(apiErr)
        setStatus(apiErr.kind === 'offline' ? 'offline' : 'error')
      })

    return () => {
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled])

  return { status, data, error, updatedAt, reload }
}

