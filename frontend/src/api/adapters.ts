import { resolveApiUrl } from './client'
import type {
  GisCamera,
  GisVehicleTrajectory,
  RawAnalyticsSummaryResponse,
  RawGlobalVehicleResponse,
  RawPlateCaptureResponse,
  RawCameraResponse,
  RawVehicleTrajectoryResponse,
  RawVideoJobResponse,
} from './types'
import {
  SOURCE_SCALES,
  type Camera,
  type CamStatus,
  type Confidence,
  type LabRun,
  type PlateReading,
  type SeriesPoint,
  type Vehicle,
} from '../data'

/**
 * Exact normalized key for strict camera-to-job matching.
 * Never merges CAM_02 with CAM-002 (they are distinct locations in configs/cameras.yaml).
 */
export function canonicalCamMatchKey(id: string | null | undefined): string {
  return (id ?? '').trim().toUpperCase()
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  )
}

/**
 * Adapts backend CameraResponse + completed recorded video jobs into UI Camera records.
 * Truthfulness rules:
 * - Never infer "live" solely from a configured camera row (status:"online" in DB is static config).
 * - Only classify a camera as "recorded" when a completed video-testing job exists with an exact camera_id match.
 * - Otherwise mark as "configured" (no live stream/heartbeat) or "offline" if backend explicitly marks offline.
 */
export function adaptCameras(rawCameras: RawCameraResponse[], jobs: RawVideoJobResponse[] = []): Camera[] {
  const latestRecordedByCam = new Map<string, RawVideoJobResponse>()
  for (const job of jobs) {
    if ((job.status !== 'COMPLETED' && job.status !== 'PARTIAL_SUCCESS') || !job.video_relative_url) continue
    const key = canonicalCamMatchKey(job.camera_id)
    const prev = latestRecordedByCam.get(key)
    const jobTime = job.updated_at ?? job.created_at ?? ''
    const prevTime = prev?.updated_at ?? prev?.created_at ?? ''
    if (!prev || jobTime >= prevTime) {
      latestRecordedByCam.set(key, job)
    }
  }

  return rawCameras.map((c) => {
    const matchedJob = latestRecordedByCam.get(canonicalCamMatchKey(c.id))
    const rawStatus = (c.status ?? '').toLowerCase()

    let status: CamStatus = 'configured'
    if (rawStatus === 'offline') status = 'offline'
    else if (matchedJob) status = 'recorded'

    const coords: [number, number] | null = isValidCoord(c.latitude, c.longitude)
      ? [c.latitude, c.longitude]
      : null

    const road = c.roadName ?? c.road_name ?? null
    const loc = c.locationName ?? road ?? null

    return {
      id: c.id,
      name: c.name || c.id,
      location: loc,
      roadName: road,
      coords,
      status,
      configuredStatus: rawStatus || 'unknown',
      lastFrame: c.lastDetection ?? null,
      fps: typeof c.fps === 'number' && c.fps > 0 ? c.fps : null,
      speedLimitKmh: c.speedLimitKmh ?? c.speed_limit_kmh ?? null,
      recordedVideoUrl: matchedJob?.video_relative_url ? resolveApiUrl(matchedJob.video_relative_url) : null,
      recordedJobId: matchedJob?.job_id ?? null,
      recordedFileName: matchedJob?.filename ?? matchedJob?.video_name ?? null,
      recordedUpdatedAt: matchedJob?.updated_at ?? null,
    }
  })
}

/**
 * Adapts UI Camera records into MapLibreTrackingMap GisCamera shape.
 * Preserves exact backend coordinates; omits cameras with invalid coordinates.
 * Note: MapLibreTrackingMap accepts camera.latitude/longitude objects and converts to [lng, lat] internally.
 */
export function toGisCameras(cams: Camera[]): GisCamera[] {
  return cams
    .filter((c): c is Camera & { coords: [number, number] } => c.coords != null)
    .map((c) => ({
      id: c.id,
      name: c.name,
      latitude: c.coords[0],
      longitude: c.coords[1],
      status: c.status === 'offline' ? 'offline' : c.configuredStatus === 'warning' ? 'warning' : 'online',
      locationName: c.location ?? undefined,
      roadName: c.roadName ?? undefined,
      speedLimitKmh: c.speedLimitKmh ?? undefined,
      fps: c.fps ?? undefined,
      lastDetection: c.lastFrame ?? undefined,
    }))
}

function resolveCanonicalConfidence(
  explicitZeroToOne: number | null | undefined,
  rawVal: number | string | null | undefined,
  scaleHint: string | null | undefined,
): Confidence {
  if (scaleHint === 'unavailable') {
    return { value: null, rawText: null, scale: 'unverified' }
  }
  if (scaleHint === '0-1') {
    const num = typeof explicitZeroToOne === 'number' ? explicitZeroToOne : typeof rawVal === 'number' ? rawVal : null
    if (num != null && Number.isFinite(num) && num >= 0 && num <= 1) {
      return { value: num, scale: '0-1' }
    }
    return { value: null, rawText: null, scale: 'unverified' }
  }
  if (rawVal == null) return { value: null, rawText: null, scale: 'unverified' }
  if (typeof rawVal === 'number') {
    return { value: Number.isFinite(rawVal) ? rawVal : null, rawText: String(rawVal), scale: 'unverified' }
  }
  const trimmed = rawVal.trim()
  const numeric = Number.parseFloat(trimmed.replace('%', ''))
  return {
    value: Number.isFinite(numeric) ? numeric : null,
    rawText: trimmed,
    scale: 'unverified',
  }
}

export function adaptPlateCaptures(raw: RawPlateCaptureResponse[]): PlateReading[] {
  return raw.map((r) => {
    const lowerStatus = (r.status ?? '').toLowerCase()
    const isLegacyVerified = lowerStatus === 'verified'
    const isTentative = isLegacyVerified || lowerStatus === 'tentative' || lowerStatus === 'stable'
    return {
      id: `CAP-${r.id}`,
      text: r.plate,
      vehicleClass: r.type || 'Unknown',
      camera: r.camId,
      date: '',
      time: r.timestamp || 'Not available',
      confidence: resolveCanonicalConfidence(r.ocr_confidence, r.raw_confidence ?? r.confidence, r.confidence_scale),
      status: isTentative ? 'tentative' : 'review',
      legacyLabel: isLegacyVerified ? 'Verified' : 'Review',
      vehicleId: null,
    }
  })
}

export function adaptVehicles(raw: RawGlobalVehicleResponse[]): Vehicle[] {
  return raw.map((v) => {
    const timeline = Array.isArray(v.timeline) ? v.timeline : []
    const sightings = timeline.map((t) => ({
      camera: t.camera_id,
      cameraName: t.camera_name ?? undefined,
      roadName: t.road_name ?? undefined,
      time: t.timestamp ?? 'Not available',
      confidence: resolveCanonicalConfidence(
        t.ocr_confidence,
        t.raw_ocr_confidence ?? t.confidence,
        t.confidence_scale ?? SOURCE_SCALES.reidMatch,
      ),
    }))

    const fallbackCams = Array.isArray(v.camera_observations) ? v.camera_observations : []
    const effectiveSightings =
      sightings.length > 0
        ? sightings
        : fallbackCams.map((camId) => ({
            camera: camId,
            time: 'Not available',
            confidence: { value: null, scale: SOURCE_SCALES.reidMatch } as Confidence,
          }))

    const createdDate = v.created_at ? v.created_at.slice(0, 10) : ''

    return {
      id: v.global_vehicle_id,
      plate: v.plate_text ?? null,
      vehicleClass: v.vehicle_class || 'Unknown',
      date: createdDate,
      matchConfidence: resolveCanonicalConfidence(
        v.match_confidence,
        v.match_confidence,
        v.match_confidence_scale ?? SOURCE_SCALES.reidMatch,
      ),
      cameraCount: v.camera_count ?? fallbackCams.length,
      firstSeenCam: v.first_seen_cam ?? fallbackCams[0] ?? null,
      lastSeenCam: v.last_seen_cam ?? fallbackCams[fallbackCams.length - 1] ?? null,
      hasImage: false, // Backend does not expose vehicle crop image URLs.
      sightings: effectiveSightings,
    }
  })
}

export function adaptTrajectoryToGis(raw: RawVehicleTrajectoryResponse | null): GisVehicleTrajectory | null {
  if (!raw || !Array.isArray(raw.detections) || raw.detections.length === 0) return null
  return {
    plate: raw.plate,
    status: raw.status ?? undefined,
    totalDistanceKm: raw.totalDistanceKm ?? undefined,
    avgSpeedKmH: raw.speed_is_estimated === false ? undefined : raw.avgSpeedKmH ?? undefined,
    detections: raw.detections
      .filter((d) => isValidCoord(d.latitude, d.longitude))
      .map((d) => ({
        cameraId: d.cameraId,
        cameraName: d.cameraName ?? undefined,
        latitude: d.latitude,
        longitude: d.longitude,
        timestamp: d.timestamp || 'Not available',
        plate: d.plate,
        vehicleType: d.vehicleType,
        confidence: typeof d.confidence === 'number' && Number.isFinite(d.confidence) ? d.confidence : null,
        confidenceScale: d.confidence_scale === '0-1' ? '0-1' : 'unverified',
        direction: d.direction ?? undefined,
        speed: d.speed_is_estimated === false ? undefined : d.speed ?? undefined,
      })),
  }
}

export function adaptVideoJobToLabRun(job: RawVideoJobResponse): LabRun {
  const detections = Array.isArray(job.metrics?.detections) ? job.metrics!.detections! : []
  const vehicles = detections.map((d) => ({
    track: `T-${String(d.track_id).padStart(3, '0')}`,
    trackId: d.track_id,
    vehicleClass: d.vehicle_class || 'Unknown',
    plate: d.plate_text ?? null,
    plateStatus: d.plate_status ?? 'unknown',
    confidence: {
      value: typeof d.confidence === 'number' && Number.isFinite(d.confidence) ? d.confidence : null,
      // Confirmed in JOB-CAM01/02/03 job_state.json: Video Lab pipeline outputs 0-1 confidence.
      scale: SOURCE_SCALES.videoLab,
    } as Confidence,
    frameCount: d.frame_count ?? null,
    reidCount: d.reid_count ?? null,
    vehicleId: null,
  }))

  const plates = detections
    .filter((d) => d.plate_text && d.plate_text.trim())
    .map((d, idx) => ({
      id: `${job.job_id}-LP-${d.track_id}-${idx}`,
      text: d.plate_text!.trim(),
      track: `T-${String(d.track_id).padStart(3, '0')}`,
      plateStatus: d.plate_status ?? 'unknown',
      confidence: {
        value: typeof d.confidence === 'number' && Number.isFinite(d.confidence) ? d.confidence : null,
        scale: SOURCE_SCALES.videoLab,
      } as Confidence,
    }))

  return {
    id: job.job_id,
    file: job.filename ?? job.video_name ?? job.job_id,
    camera: job.camera_id,
    status: job.status,
    stage: job.stage ?? job.status,
    stageLabel: job.stage_label ?? null,
    recordedAt: job.created_at ? job.created_at.replace('T', ' ').slice(0, 19) : 'Not provided',
    processedAt: job.updated_at ? job.updated_at.replace('T', ' ').slice(0, 19) : 'Not provided',
    videoUrl: job.video_relative_url ? resolveApiUrl(job.video_relative_url) : null,
    durationSec: null, // Derived dynamically from <video> loadedmetadata event.
    warning: job.warning ?? job.ingestion_error ?? job.metrics?.db_ingest_error ?? null,
    metrics: job.metrics ?? null,
    vehicles,
    plates,
  }
}

export interface AdaptedAnalytics {
  storageSource: 'database' | 'memory_cache' | 'checkpoint_file' | 'unknown'
  dataOrigin: 'real' | 'simulated' | 'mixed' | 'unknown'
  provenance: 'real' | 'simulated' | 'mixed' | 'unknown'
  provenanceNote: string | null
  datasetType: string
  totalGlobalVehicles: number | null
  totalObservations: number | null
  totalTrajectories: number | null
  multiCameraVehicles: number | null
  cameraVolumes: { cameraId: string; observations: number; uniqueVehicles: number | null; simulatedFlowVph: number | null; durationSec: number | null }[]
  classMix: { k: string; n: number }[]
  timeSeries: SeriesPoint[]
  timeSeriesUnavailableReason: string | null
  odMatrix: {
    cameras: string[]
    matrix: Record<string, Record<string, number>>
    totalTrips: number
  } | null
  routeDensities: { fromCamera: string; toCamera: string; vehicleCount: number }[]
  heatmapPoints: { cameraId: string; latitude: number; longitude: number; vehicleCount: number; intensity: number }[]
}

export function adaptAnalyticsSummary(raw: RawAnalyticsSummaryResponse): AdaptedAnalytics {
  const datasetType = raw.dataset_type ?? 'unknown'
  const lower = datasetType.toLowerCase()
  const rawStorage = (raw.storage_source ?? '').toLowerCase()
  const storageSource: AdaptedAnalytics['storageSource'] =
    rawStorage === 'database' || rawStorage === 'memory_cache' || rawStorage === 'checkpoint_file'
      ? rawStorage
      : lower === 'database_aggregated'
        ? 'database'
        : 'unknown'

  const rawOrigin = (raw.data_origin ?? raw.provenance ?? '').toLowerCase()
  const dataOrigin: AdaptedAnalytics['dataOrigin'] =
    raw.is_simulated === true || rawOrigin === 'simulated' || lower.includes('simulated')
      ? 'simulated'
      : rawOrigin === 'mixed'
        ? 'mixed'
        : rawOrigin === 'real' && raw.is_simulated === false
          ? 'real'
          : 'unknown'

  const provenance = dataOrigin

  const cameraVolumes = Object.values(raw.camera_statistics ?? {})
    .map((s) => ({
      cameraId: s.camera_id,
      observations: s.total_observations ?? 0,
      uniqueVehicles: s.unique_global_vehicles ?? null,
      simulatedFlowVph: s.simulated_flow_vph ?? null,
      durationSec: s.observation_duration_seconds ?? null,
    }))
    .sort((a, b) => b.observations - a.observations)

  const classMix = Object.entries(raw.vehicle_class_statistics ?? {})
    .filter(([, n]) => typeof n === 'number' && n > 0)
    .map(([k, n]) => ({ k: k.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()), n }))
    .sort((a, b) => b.n - a.n)

  const rawSeries = Array.isArray(raw.time_series_statistics) ? raw.time_series_statistics : []
  const timeSeries: SeriesPoint[] =
    rawSeries.length >= 2
      ? rawSeries.map((pt) => {
          const rawTs = pt.bucket_start ?? pt.timestamp ?? pt.timestamp_start ?? ''
          const label = rawTs.includes('T') ? rawTs.slice(5, 16).replace('T', ' ') : rawTs
          return {
            label,
            vehicles: pt.total_observations,
            plates: pt.unique_global_vehicles ?? 0,
          }
        })
      : []

  const firstTs = rawSeries[0]?.bucket_start ?? rawSeries[0]?.timestamp ?? rawSeries[0]?.timestamp_start ?? 'unknown'
  const firstEnd = rawSeries[0]?.timestamp_end ?? ''
  const timeSeriesUnavailableReason =
    rawSeries.length === 0
      ? 'No timestamped database observations matched the active filters.'
      : rawSeries.length === 1
        ? `Only 1 bucket returned (${firstTs}${firstEnd ? ` – ${firstEnd}` : ''}). At least 2 buckets are required to render a meaningful trend.`
        : null

  const od = raw.od_statistics
  const odMatrix =
    od && Array.isArray(od.cameras) && od.cameras.length > 0 && od.matrix
      ? { cameras: od.cameras, matrix: od.matrix, totalTrips: od.total_trips ?? 0 }
      : null

  const routeDensities = (raw.route_statistics?.route_densities ?? []).map((r) => ({
    fromCamera: r.from_camera,
    toCamera: r.to_camera,
    vehicleCount: r.vehicle_count,
  }))

  const heatmapPoints = (raw.heatmap_statistics ?? [])
    .filter((p) => isValidCoord(p.latitude, p.longitude))
    .map((p) => ({
      cameraId: p.camera_id,
      latitude: p.latitude,
      longitude: p.longitude,
      vehicleCount: p.vehicle_count,
      intensity: p.traffic_intensity,
    }))

  return {
    storageSource,
    dataOrigin,
    provenance,
    provenanceNote: raw.provenance_note ?? null,
    datasetType,
    totalGlobalVehicles: raw.total_global_vehicles ?? null,
    totalObservations: raw.total_observations ?? null,
    totalTrajectories: raw.total_trajectories ?? null,
    multiCameraVehicles: raw.multi_camera_vehicles ?? null,
    cameraVolumes,
    classMix,
    timeSeries,
    timeSeriesUnavailableReason,
    odMatrix,
    routeDensities,
    heatmapPoints,
  }
}

