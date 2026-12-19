// Exact backend response contracts matching backend/app/schemas/frontend.py
// and backend/app/api/v1/{vehicles,analytics,video_testing}.py.

export interface RawCameraResponse {
  id: string
  name: string
  latitude: number
  longitude: number
  status: string
  lastDetection?: string | null
  vehicleCount?: number | null
  locationName?: string | null
  speedAvg?: string | null
  speedLimitKmh?: number | null
  speed_limit_kmh?: number | null
  roadName?: string | null
  road_name?: string | null
  fps?: number | null
  city?: string | null
  state?: string | null
}

export interface RawVehicleTimelineItem {
  camera_id: string
  camera_name?: string | null
  road_name?: string | null
  timestamp?: string | null
  first_seen_frame?: number | null
  last_seen_frame?: number | null
  status?: string | null
  confidence?: number | null
  ocr_confidence?: number | null
  raw_ocr_confidence?: number | null
  confidence_scale?: string | null
}

export interface RawGlobalVehicleResponse {
  global_vehicle_id: string
  vehicle_class: string
  plate_text?: string | null
  match_confidence?: number | null
  match_confidence_scale?: string | null
  camera_observations?: string[]
  first_seen_cam?: string | null
  last_seen_cam?: string | null
  camera_count?: number | null
  timeline?: RawVehicleTimelineItem[]
  created_at?: string | null
}

export interface RawVehicleDetectionResponse {
  cameraId: string
  cameraName?: string | null
  latitude: number
  longitude: number
  timestamp?: string | null
  plate: string
  vehicleType: string
  confidence?: number | null
  confidence_scale?: string | null
  direction?: string | null
  speed?: string | null
  speed_is_estimated?: boolean
}

export interface RawVehicleTrajectoryResponse {
  plate: string
  status?: string | null
  totalDistanceKm?: number | null
  avgSpeedKmH?: number | null
  speed_is_estimated?: boolean
  storage_source?: string | null
  data_origin?: string | null
  is_simulated?: boolean | null
  provenance?: string | null
  detections: RawVehicleDetectionResponse[]
}

export interface RawPlateCaptureResponse {
  id: number
  plate: string
  type: string
  camId: string
  timestamp?: string | null
  confidence?: string | null
  ocr_confidence?: number | null
  raw_confidence?: number | null
  confidence_scale?: string | null
  status: string
}

export interface RawVideoJobDetection {
  track_id: number
  vehicle_class: string
  plate_text?: string | null
  plate_status?: string | null
  confidence?: number | null
  frame_count?: number | null
  reid_count?: number | null
}

export interface RawVideoJobMetrics {
  total_frames?: number | null
  processed_frames?: number | null
  pipeline_fps?: number | null
  processing_time_sec?: number | null
  vehicles_detected?: number | null
  vehicle_tracks?: number | null
  plate_detections?: number | null
  plate_associations?: number | null
  ocr_attempts?: number | null
  successful_ocr_reads?: number | null
  stable_plate_tracks?: number | null
  tentative_plate_tracks?: number | null
  reid_embeddings?: number | null
  db_ingested_observations?: number | null
  db_ingest_error?: string | null
  device?: string | null
  detections?: RawVideoJobDetection[]
}

export interface RawVideoJobResponse {
  job_id: string
  camera_id: string
  camera_name?: string | null
  road_name?: string | null
  location_name?: string | null
  filename?: string | null
  video_name?: string | null
  file_size_bytes?: number | null
  status: string
  stage?: string | null
  stage_label?: string | null
  progress_percent?: number | null
  processing_status?: string | null
  output_status?: string | null
  ingestion_status?: string | null
  ingestion_error?: string | null
  warning?: string | null
  created_at?: string | null
  updated_at?: string | null
  error?: string | null
  metrics?: RawVideoJobMetrics | null
  video_relative_url?: string | null
}

export interface RawVideoJobCreatedResponse {
  job_id: string
  camera_id: string
  camera_name: string
  status: string
  filename: string
  message: string
}

export interface RawAnalyticsCameraStat {
  camera_id: string
  total_observations?: number
  unique_global_vehicles?: number
  name?: string
  latitude?: number
  longitude?: number
  vehicle_classes?: Record<string, number>
  observation_duration_seconds?: number
  simulated_flow_vpm?: number
  simulated_flow_vph?: number
}

export interface RawHeatmapPoint {
  camera_id: string
  latitude: number
  longitude: number
  road_name?: string
  vehicle_count: number
  traffic_intensity: number
}

export interface RawAnalyticsSummaryResponse {
  dataset_type?: string
  storage_source?: string
  data_origin?: string
  provenance?: string
  is_simulated?: boolean | null
  provenance_note?: string | null
  analytics_processing_time_seconds?: number
  total_global_vehicles?: number
  total_observations?: number
  total_trajectories?: number
  multi_camera_vehicles?: number
  camera_statistics?: Record<string, RawAnalyticsCameraStat>
  vehicle_class_statistics?: Record<string, number>
  od_statistics?: {
    cameras?: string[]
    matrix?: Record<string, Record<string, number>>
    origin_counts?: Record<string, number>
    destination_counts?: Record<string, number>
    total_trips?: number
    multi_camera_vehicles?: number
  }
  route_statistics?: {
    route_densities?: { from_camera: string; to_camera: string; vehicle_count: number }[]
    total_transitions?: number
  }
  heatmap_statistics?: RawHeatmapPoint[]
  time_series_statistics?: {
    timestamp?: string
    bucket_start?: string
    granularity?: 'minute' | 'hour' | string
    timestamp_start?: string
    timestamp_end?: string
    bucket_index?: number
    total_observations: number
    unique_global_vehicles?: number
    vehicle_classes?: Record<string, number>
  }[]
  filters_applied?: {
    date_from?: string | null
    date_to?: string | null
    camera_id?: string | null
  }
  route_prediction_statistics?: Record<string, unknown>
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  skip: number
  limit: number
}

export interface RawCrossCameraMatchItem {
  id: number
  camera_a: string
  track_a: number
  camera_b: string
  track_b: number
  global_vehicle_id: string | null
  reid_similarity: number | null
  plate_match: boolean
  class_match: boolean
  available_evidence: string[]
  match_score: number | null
  threshold: number | null
  matched: boolean
  created_at: string | null
}

export interface RawVehicleMatchesResponse {
  vehicle_id: string
  plate_text: string | null
  storage_source: string
  data_origin: string
  matches: RawCrossCameraMatchItem[]
}

export interface RawRoutePredictionNextCam {
  camera_id: string
  probability: number
}

export interface RawVehiclePredictionsResponse {
  vehicle_id: string
  plate_text: string | null
  storage_source: string
  data_origin: string
  prediction_available: boolean
  current_camera: string | null
  predictions: RawRoutePredictionNextCam[]
  created_at: string | null
}

export interface RawHealthResponse {
  status: string
}

// ── Shared GIS-compatible types (used by preserved MapLibreTrackingMap) ──
export interface GisCamera {
  id: string
  name: string
  latitude: number
  longitude: number
  status: 'online' | 'warning' | 'offline'
  lastDetection?: string
  vehicleCount?: number
  locationName?: string
  roadName?: string
  road_name?: string
  speedLimitKmh?: number
  speed_limit_kmh?: number
  speedAvg?: string
  fps?: number
  city?: string
  state?: string
}

export interface GisVehicleDetection {
  cameraId: string
  cameraName?: string
  latitude: number
  longitude: number
  timestamp: string
  plate: string
  vehicleType: string
  confidence: number | null
  confidenceScale?: '0-1' | '0-100' | 'unverified'
  direction?: string
  speed?: string
}

export interface GisVehicleTrajectory {
  plate: string
  detections: GisVehicleDetection[]
  totalDistanceKm?: number
  avgSpeedKmH?: number
  status?: string
}

