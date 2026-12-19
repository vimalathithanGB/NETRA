"""Vehicle trajectory query and reconstruction service."""
from typing import Optional, List
from fastapi import HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.models.entities import VehicleTrajectory, TrajectorySegment, Camera, VehicleObservation, GlobalVehicle
from app.schemas.frontend import VehicleTrajectoryResponse, VehicleDetectionResponse


_KNOWN_SEED_GV_IDS = {
    "GV-TN-38-AB1234",
    "GV-DL-04-C8891",
    "GV-HR-26-DK5092",
    "GV-UP-16-F3301",
}


def _normalize_plate(plate: str) -> str:
    return (plate or "").replace(" ", "").replace("-", "").replace("_", "").upper()


CAMERA_ID_ALIASES = {
    "CAM-001": "CAM_01",
    "CAM_001": "CAM_01",
    "CAM-1": "CAM_01",
    "CAM_1": "CAM_01",
}


def _resolve_cam(cameras_map: dict, cid: str) -> Optional[Camera]:
    if not cid:
        return None
    canonical = CAMERA_ID_ALIASES.get(cid, cid)
    return cameras_map.get(canonical) or cameras_map.get(cid)


def get_vehicle_trajectory_by_plate(db: Session, plate_text: str) -> Optional[VehicleTrajectoryResponse]:
    """
    Retrieve vehicle trajectory by license plate string.
    Reconstructs camera detections along the corridor with geo-coordinates.
    """
    norm = _normalize_plate(plate_text)
    if not norm:
        return None

    try:
        # Search in trajectories matching normalized plate or global_vehicle_id
        # Also resolve plate to global_vehicle_id if plate is tracked on GlobalVehicle or VehicleObservation
        matched_gv_ids = set()
        gvs = db.execute(select(GlobalVehicle).where(GlobalVehicle.plate_text.isnot(None))).scalars().all()
        for gv in gvs:
            if _normalize_plate(gv.plate_text) == norm:
                matched_gv_ids.add(_normalize_plate(gv.global_vehicle_id))

        obs_plates = db.execute(select(VehicleObservation).where(VehicleObservation.plate_text.isnot(None))).scalars().all()
        for obs in obs_plates:
            if _normalize_plate(obs.plate_text) == norm and obs.global_vehicle_id:
                matched_gv_ids.add(_normalize_plate(obs.global_vehicle_id))

        trajectories = db.execute(select(VehicleTrajectory)).scalars().all()
        target_traj: Optional[VehicleTrajectory] = None
        for t in trajectories:
            t_plate_norm = _normalize_plate(t.plate_text) if t.plate_text else None
            t_gv_norm = _normalize_plate(t.global_vehicle_id) if t.global_vehicle_id else None
            if t_plate_norm == norm or t_gv_norm == norm or (t_gv_norm and t_gv_norm in matched_gv_ids):
                target_traj = t
                break

        if not target_traj:
            return None

        # Fetch camera map for fast lookup
        cameras = {c.id: c for c in db.execute(select(Camera)).scalars().all()}

    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading vehicle trajectory.",
        ) from exc

    detections: List[VehicleDetectionResponse] = []
    # If trajectory has segments, build detections from segments
    if target_traj.segments:
        # Sort segments by id/created_at
        sorted_segs = sorted(target_traj.segments, key=lambda s: s.id)
        for idx, seg in enumerate(sorted_segs):
            from_cam = _resolve_cam(cameras, seg.from_camera)
            to_cam = _resolve_cam(cameras, seg.to_camera)

            if idx == 0 and from_cam:
                detections.append(
                    VehicleDetectionResponse(
                        cameraId=from_cam.id,
                        cameraName=from_cam.name,
                        latitude=from_cam.latitude,
                        longitude=from_cam.longitude,
                        timestamp=seg.from_timestamp,
                        plate=target_traj.plate_text or plate_text,
                        vehicleType=target_traj.vehicle_class,
                        confidence=None,
                        confidence_scale="unavailable",
                        direction=seg.direction,
                        speed=None,
                        speed_is_estimated=False,
                    )
                )

            if to_cam:
                detections.append(
                    VehicleDetectionResponse(
                        cameraId=to_cam.id,
                        cameraName=to_cam.name,
                        latitude=to_cam.latitude,
                        longitude=to_cam.longitude,
                        timestamp=seg.to_timestamp,
                        plate=target_traj.plate_text or plate_text,
                        vehicleType=target_traj.vehicle_class,
                        confidence=None,
                        confidence_scale="unavailable",
                        direction=seg.direction,
                        speed=None,
                        speed_is_estimated=False,
                    )
                )

    # Ensure all cameras in camera_sequence or observed by this global vehicle are represented
    existing_cam_ids = {d.cameraId for d in detections}
    seq_cams = list(target_traj.camera_sequence or [])
    if target_traj.global_vehicle_id:
        obs_cams = db.execute(
            select(VehicleObservation.camera_id)
            .where(VehicleObservation.global_vehicle_id == target_traj.global_vehicle_id)
            .order_by(VehicleObservation.id)
        ).scalars().all()
        for c in obs_cams:
            if c not in seq_cams:
                seq_cams.append(c)

    for idx, cam_id in enumerate(seq_cams):
        cam = _resolve_cam(cameras, cam_id)
        if cam and cam.id not in existing_cam_ids:
            detections.append(
                VehicleDetectionResponse(
                    cameraId=cam.id,
                    cameraName=cam.name,
                    latitude=cam.latitude,
                    longitude=cam.longitude,
                    timestamp=None,
                    plate=target_traj.plate_text or plate_text,
                    vehicleType=target_traj.vehicle_class,
                    confidence=None,
                    confidence_scale="unavailable",
                    direction=None,
                    speed=None,
                    speed_is_estimated=False,
                )
            )
            existing_cam_ids.add(cam.id)

    uses_sim_cam = any(
        (c := _resolve_cam(cameras, d.cameraId)) is not None and (c.road_name or "").upper().startswith("SIMULATED_")
        for d in detections
    )
    if (target_traj.global_vehicle_id in _KNOWN_SEED_GV_IDS) or uses_sim_cam:
        data_origin = "simulated"
        is_simulated: Optional[bool] = True
    else:
        data_origin = "unknown"
        is_simulated = None

    return VehicleTrajectoryResponse(
        plate=target_traj.plate_text or plate_text,
        status="Active Track",
        totalDistanceKm=round(target_traj.total_distance_meters / 1000.0, 1) if target_traj.total_distance_meters else None,
        avgSpeedKmH=None,
        speed_is_estimated=False,
        storage_source="database",
        data_origin=data_origin,
        is_simulated=is_simulated,
        provenance=data_origin,
        detections=detections,
    )
