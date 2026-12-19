// Type-only compatibility bridge for preserved MapLibreTrackingMap.tsx.
// No legacy mock/fetch code is copied here.
export type {
  GisCamera as Camera,
  GisVehicleDetection as VehicleDetection,
  GisVehicleTrajectory as VehicleTrajectory,
} from '../api/types'

