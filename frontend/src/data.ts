// Shared UI types and pure formatting helpers.
// NO demonstration fixture arrays are imported by production screens here.
// Optional opt-in fixtures live exclusively in ./demoFixtures.ts (gated by VITE_DEMO_MODE=true).

import type { RawVideoJobMetrics } from './api/types'

export type Route = 'overview' | 'monitor' | 'investigate' | 'analytics' | 'lab' | 'handoff'
export type PreviewState = 'populated' | 'loading' | 'empty' | 'error' | 'offline'
export type CamStatus = 'live' | 'recorded' | 'simulated' | 'configured' | 'offline'
export type ReviewStatus = 'tentative' | 'review' | 'confirmed'

/* ── Confidence ──────────────────────────────────────────────────────────────
 * Format strictly from the scale documented for each data source. Never infer
 * the scale from individual values, and never substitute "more plausible" ones.
 */
export type Scale = '0-1' | '0-100' | 'unverified'
export interface Confidence {
  value: number | null
  rawText?: string | null
  scale: Scale
}

export const SOURCE_SCALES = {
  // Backend /api/v1/plates/captures mixes 0-1 and 0-100 floats inside a "%"-suffixed string.
  anprStream: 'unverified' as Scale,
  // Backend /api/v1/vehicles mixes 0-1 (ingest_service) and 0-100 (fallback / trajectory_service).
  reidMatch: 'unverified' as Scale,
  // Video Lab job_state.json pipeline contract: 0–1 (confirmed in JOB-CAM01/02/03 artifacts).
  videoLab: '0-1' as Scale,
}

export function formatConfidence(c: Confidence): { text: string; flagged: boolean } {
  if (c.value == null || !Number.isFinite(c.value)) return { text: 'Not available', flagged: false }
  if (c.scale === '0-1') {
    if (c.value < 0 || c.value > 1) return { text: `${c.value} (invalid 0-1 range)`, flagged: true }
    return { text: `${(c.value * 100).toFixed(2)}%`, flagged: false }
  }
  if (c.scale === '0-100') {
    if (c.value < 0 || c.value > 100) return { text: `${c.value} (invalid 0-100 range)`, flagged: true }
    return { text: `${c.value.toFixed(2)}%`, flagged: false }
  }
  return { text: c.rawText ?? String(c.value), flagged: true }
}

/* ── Cameras ─────────────────────────────────────────────────────────────── */
export interface Camera {
  id: string
  name: string
  location: string | null
  roadName?: string | null
  coords: [number, number] | null // [latitude, longitude]
  status: CamStatus
  configuredStatus?: string
  lastFrame: string | null
  fps: number | null
  speedLimitKmh?: number | null
  durationSec?: number
  recordedVideoUrl?: string | null
  recordedJobId?: string | null
  recordedFileName?: string | null
  recordedUpdatedAt?: string | null
}

export const CITY = 'Coimbatore'
export const camLabel = (c: Camera) => (c.location ? c.location : c.name || 'Location not provided')

/* ── Plate observations ──────────────────────────────────────────────────── */
export interface PlateReading {
  id: string
  text: string
  vehicleClass: string
  camera: string
  date: string
  time: string
  confidence: Confidence
  status: ReviewStatus
  /** Label returned by backend. "Verified" only reflects OCR temporal consensus, NOT registry check. */
  legacyLabel: 'Review' | 'Verified'
  vehicleId: string | null
}

/* ── Tracked vehicles ────────────────────────────────────────────────────── */
export interface Sighting {
  camera: string
  cameraName?: string
  roadName?: string
  time: string
  observationId?: string
  confidence: Confidence
}

export interface Vehicle {
  id: string
  plate: string | null
  vehicleClass: string
  date: string
  matchConfidence: Confidence
  cameraCount?: number
  firstSeenCam?: string | null
  lastSeenCam?: string | null
  hasImage: boolean
  sightings: Sighting[]
}

/* ── Analytics ───────────────────────────────────────────────────────────── */
export interface SeriesPoint {
  label: string
  vehicles: number
  plates: number
}

/* ── Video Lab ───────────────────────────────────────────────────────────── */
export interface LabVehicle {
  track: string
  trackId?: number
  vehicleClass: string
  firstSec?: number | null
  lastSec?: number | null
  plate: string | null
  plateStatus?: string
  confidence?: Confidence
  frameCount?: number | null
  reidCount?: number | null
  vehicleId: string | null
}

export interface LabPlate {
  id: string
  text: string
  sec?: number | null
  confidence: Confidence
  track: string
  plateStatus?: string
}

export interface LabRun {
  id: string
  file: string
  camera: string
  status: string
  stage?: string | null
  stageLabel?: string | null
  recordedAt: string
  processedAt: string
  videoUrl: string | null
  durationSec: number | null
  warning?: string | null
  metrics?: RawVideoJobMetrics | null
  vehicles: LabVehicle[]
  plates: LabPlate[]
}

export const fmtDuration = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
export const norm = (v: string) => v.toUpperCase().replace(/[\s_-]/g, '')
