import type { Camera, PlateReading, PreviewState, Route } from './data'
import type { ApiError } from './api/client'
import type { LoadStatus } from './api/hooks'
import type { RawVideoJobResponse } from './api/types'

export interface Go {
  route: (r: Route) => void
  camera: (id: string) => void
  observation: (id: string) => void
  vehicle: (id: string) => void
  search: (q: string) => void
}

export interface SharedData {
  demoMode: boolean
  backendHealth: 'checking' | 'ok' | 'offline'
  camerasStatus: LoadStatus
  cameras: Camera[]
  camerasError: ApiError | null
  platesStatus: LoadStatus
  plates: PlateReading[]
  platesError: ApiError | null
  jobsStatus: LoadStatus
  jobs: RawVideoJobResponse[]
  jobsError: ApiError | null
  updatedAt: string | null
  refreshAll: () => void
}

export interface ScreenProps {
  state: PreviewState
  go: Go
  onRetry: () => void
  shared: SharedData
}
