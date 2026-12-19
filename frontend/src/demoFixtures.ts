// ISOLATED OPTIONAL DEMONSTRATION FIXTURES.
// Loaded ONLY when VITE_DEMO_MODE=true is explicitly set at build/dev time.
// API failures NEVER fall back to this file.

import type { Camera, LabRun, PlateReading, Vehicle } from './data'
import type { AdaptedAnalytics } from './api/adapters'

export const demoCameras: Camera[] = [
  { id: 'CAM_01', name: 'CAM_01 - METTUPALAYAM_ROAD_NORTH', location: 'Mettupalayam Rd Flyover (Demo)', roadName: 'METTUPALAYAM_ROAD_NORTH', coords: [11.0168, 76.9558], status: 'simulated', configuredStatus: 'demo', lastFrame: null, fps: 30 },
  { id: 'CAM_02', name: 'CAM_02 - DR_RADHAKRISHNAN_ROAD', location: 'Dr. Radhakrishnan Rd Central (Demo)', roadName: 'DR_RADHAKRISHNAN_ROAD', coords: [11.0192, 76.9581], status: 'simulated', configuredStatus: 'demo', lastFrame: null, fps: 30 },
  { id: 'CAM_03', name: 'CAM_03 - SIVANANDA_COLONY_AVENUE', location: 'Sivananda Colony Junction (Demo)', roadName: 'SIVANANDA_COLONY_AVENUE', coords: [11.0225, 76.9610], status: 'offline', configuredStatus: 'offline', lastFrame: null, fps: null },
]

export const demoPlates: PlateReading[] = [
  { id: 'DEMO-1', text: 'TN38DEMO01', vehicleClass: 'Car', camera: 'CAM_01', date: '2026-12-19', time: '10:41:21', confidence: { value: 0.91, rawText: '0.91', scale: 'unverified' }, status: 'tentative', legacyLabel: 'Verified', vehicleId: 'DEMO-GV-1' },
  { id: 'DEMO-2', text: 'DEMO99', vehicleClass: 'Truck', camera: 'CAM_02', date: '2026-12-19', time: '10:35:08', confidence: { value: 64.5, rawText: '64.5%', scale: 'unverified' }, status: 'review', legacyLabel: 'Review', vehicleId: null },
]

export const demoVehicles: Vehicle[] = [
  {
    id: 'DEMO-GV-1', plate: 'TN38DEMO01', vehicleClass: 'Car', date: '2026-12-19', matchConfidence: { value: 0.91, scale: 'unverified' },
    cameraCount: 2, firstSeenCam: 'CAM_01', lastSeenCam: 'CAM_02', hasImage: false,
    sightings: [
      { camera: 'CAM_01', time: '10:41:21', confidence: { value: 0.91, scale: 'unverified' } },
      { camera: 'CAM_02', time: '10:45:10', confidence: { value: 0.89, scale: 'unverified' } },
    ],
  },
]

export const demoRuns: LabRun[] = [
  {
    id: 'DEMO-RUN-01', file: 'demo_sample.mp4', camera: 'CAM_01', status: 'COMPLETED', stage: 'COMPLETED',
    stageLabel: 'Demonstration fixture (not from backend).', recordedAt: '2026-12-19 10:00:00', processedAt: '2026-12-19 10:02:00',
    videoUrl: null, durationSec: null, metrics: null,
    vehicles: [{ track: 'T-001', trackId: 1, vehicleClass: 'car', plate: 'TN38DEMO01', plateStatus: 'stable', confidence: { value: 0.8646, scale: '0-1' }, frameCount: 120, reidCount: 12, vehicleId: null }],
    plates: [{ id: 'DEMO-LP-1', text: 'TN38DEMO01', track: 'T-001', plateStatus: 'stable', confidence: { value: 0.8646, scale: '0-1' } }],
  },
]

export const demoAnalytics: AdaptedAnalytics = {
  storageSource: 'unknown',
  dataOrigin: 'simulated',
  provenance: 'simulated',
  provenanceNote: 'Isolated demonstration fixtures (not live data).',
  datasetType: 'demo_mode_fixture',
  totalGlobalVehicles: 1,
  totalObservations: 2,
  totalTrajectories: 1,
  multiCameraVehicles: 1,
  cameraVolumes: [
    { cameraId: 'CAM_01', observations: 1, uniqueVehicles: 1, simulatedFlowVph: null, durationSec: null },
    { cameraId: 'CAM_02', observations: 1, uniqueVehicles: 1, simulatedFlowVph: null, durationSec: null },
  ],
  classMix: [{ k: 'Car', n: 1 }, { k: 'Truck', n: 1 }],
  timeSeries: [],
  timeSeriesUnavailableReason: 'Explicit demo mode contains no time-series buckets.',
  odMatrix: null,
  routeDensities: [],
  heatmapPoints: [],
}

