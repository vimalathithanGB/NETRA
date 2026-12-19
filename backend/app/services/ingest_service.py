"""AI Engine Ingestion Service.

Processes and stores confirmed AI Engine pipeline outputs:
- Camera Vehicle Tracks (VehicleObservation)
- Cross-Camera Matches (CrossCameraMatch)
- Global Vehicles (GlobalVehicle)
- Trajectories with segments (VehicleTrajectory, TrajectorySegment)
- Route Predictions (RoutePrediction)
"""
from typing import List, Optional, Dict, Any, Tuple
from datetime import datetime, timezone
from sqlalchemy.orm import Session
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from app.models.entities import (
    Camera,
    GlobalVehicle,
    VehicleObservation,
    LicensePlate,
    CrossCameraMatch,
    VehicleTrajectory,
    TrajectorySegment,
    RoutePrediction,
    CameraTransition,
)
from app.schemas.ai_contracts import (
    VehicleTrackInput,
    CrossCameraMatchInput,
    GlobalVehicleInput,
    TrajectoryInput,
    RoutePredictionInput,
    UnifiedAIIngestPayload,
)


def _ensure_camera_exists(db: Session, camera_id: str) -> None:
    """Ensure foreign key target camera exists, creating from configuration or stub if new."""
    cam = db.get(Camera, camera_id)
    if not cam:
        from app.services.camera_service import DEFAULT_CAMERAS
        cam_meta = next((c for c in DEFAULT_CAMERAS if c["id"] == camera_id), None)
        if cam_meta:
            lat = cam_meta["latitude"]
            lon = cam_meta["longitude"]
            name = cam_meta["name"]
            loc_name = cam_meta.get("location_name", name)
        else:
            lat = 11.0168
            lon = 76.9558
            name = f"Camera {camera_id}"
            loc_name = f"Sensor Node {camera_id}"

        stub = Camera(
            id=camera_id,
            name=name,
            latitude=lat,
            longitude=lon,
            location_geom=f"SRID=4326;POINT({lon} {lat})",
            location_name=loc_name,
            status="online",
            fps=30,
        )
        db.add(stub)
        db.flush()



def normalize_plate(plate: Optional[str]) -> str:
    """Consistently normalizes license plate strings (removes spaces, hyphens, underscores; uppercase)."""
    if not plate:
        return ""
    import re
    return re.sub(r"[\s\-_]", "", str(plate)).upper()


def is_reliable_plate(
    plate_text: Optional[str],
    plate_status: Optional[str] = "unknown",
    plate_confidence: Optional[float] = None,
    best_ocr_confidence: Optional[float] = None,
    valid_observation_count: Optional[int] = 0,
) -> bool:
    """
    Evaluates whether an OCR license plate observation meets the explicit reliability
    criteria required to resolve or establish a canonical GlobalVehicle identity:

    Policy:
    1. Plate text must be non-empty and at least 3 characters in normalized alphanumeric form.
    2. Must contain at least one ASCII letter and at least one ASCII digit (standard vehicle registration),
       preventing fragments like 'FO', '382', '434'.
    3. Reliability Status & Confidence:
       - 'stable' plate_status: Reliable (verified by multi-frame temporal voting & regex format).
       - 'tentative' plate_status: Reliable if peak confidence >= 0.70 (or >= 70.0) AND valid_observation_count >= 1.
       - 'unknown' or other: Reliable only if peak confidence >= 0.80 (or >= 80.0) AND valid_observation_count >= 1.
    """
    norm = normalize_plate(plate_text)
    if not norm or len(norm) < 3:
        return False

    has_alpha = any(c.isalpha() for c in norm)
    has_digit = any(c.isdigit() for c in norm)
    if not (has_alpha and has_digit):
        return False

    status = (plate_status or "unknown").lower()

    def _norm_conf(c: Optional[float]) -> float:
        if c is None:
            return 0.0
        return c / 100.0 if c > 1.0 else c

    best_conf = max(_norm_conf(best_ocr_confidence), _norm_conf(plate_confidence))
    valid_cnt = valid_observation_count or 0

    if status == "stable":
        return True
    elif status == "tentative":
        return best_conf >= 0.70 and valid_cnt >= 1
    else:
        return best_conf >= 0.80 and valid_cnt >= 1


def _find_or_create_global_vehicle(
    db: Session,
    plate_text: str,
    vehicle_class: str,
    confidence: Optional[float] = None,
) -> GlobalVehicle:
    """
    Finds or safely creates a canonical GlobalVehicle for a reliable plate.
    1. Looks for an existing GlobalVehicle by normalized plate_text.
    2. If not found by GlobalVehicle.plate_text, checks existing VehicleObservation records
       to see if this plate is already linked to a GlobalVehicle.
    3. If an existing GlobalVehicle is found, reuses it and updates missing metadata (plate_text, class).
    4. If not found, deterministically checks candidate ID f"GV-{norm_plate}" and creates a new GlobalVehicle.
    """
    norm = normalize_plate(plate_text)
    if not norm:
        raise ValueError("Cannot resolve GlobalVehicle with empty normalized plate.")

    # 1. Search GlobalVehicle by plate_text (exact or normalized match)
    all_gvs = db.execute(
        select(GlobalVehicle).where(GlobalVehicle.plate_text.isnot(None))
    ).scalars().all()

    for gv in all_gvs:
        if normalize_plate(gv.plate_text) == norm:
            if not gv.vehicle_class and vehicle_class:
                gv.vehicle_class = vehicle_class
            norm_conf = (confidence / 100.0) if (confidence and confidence > 1.0) else confidence
            if norm_conf and (not gv.match_confidence or norm_conf > gv.match_confidence):
                gv.match_confidence = round(norm_conf, 4)
            return gv

    # 2. Check if any existing observation with this plate is already linked to a GlobalVehicle
    linked_obs = db.execute(
        select(VehicleObservation).where(
            VehicleObservation.plate_text.isnot(None),
            VehicleObservation.global_vehicle_id.isnot(None)
        )
    ).scalars().all()
    for obs in linked_obs:
        if normalize_plate(obs.plate_text) == norm and obs.global_vehicle_id:
            gv = db.get(GlobalVehicle, obs.global_vehicle_id)
            if gv:
                if not gv.plate_text:
                    gv.plate_text = plate_text
                return gv

    # 3. No existing GlobalVehicle found. Construct canonical ID.
    candidate_id = f"GV-{norm}"
    existing_by_id = db.get(GlobalVehicle, candidate_id)
    if existing_by_id:
        if not existing_by_id.plate_text:
            existing_by_id.plate_text = plate_text
        if not existing_by_id.vehicle_class and vehicle_class:
            existing_by_id.vehicle_class = vehicle_class
        return existing_by_id

    # 4. Create new GlobalVehicle record safely with savepoint
    norm_conf = (confidence / 100.0) if (confidence and confidence > 1.0) else (confidence or 0.95)
    new_gv = GlobalVehicle(
        global_vehicle_id=candidate_id,
        vehicle_class=vehicle_class or "Vehicle",
        plate_text=plate_text,
        match_confidence=round(norm_conf, 4),
    )
    try:
        with db.begin_nested():
            db.add(new_gv)
            db.flush()
        return new_gv
    except Exception:
        existing = db.get(GlobalVehicle, candidate_id)
        if existing:
            return existing
        raise


def _sync_license_plate(
    db: Session,
    plate_text: Optional[str],
    plate_status: Optional[str] = "unknown",
    confidence: Optional[float] = None,
    vehicle_class: Optional[str] = None,
    camera_id: Optional[str] = None,
) -> None:
    """Synchronize OCR plate sighting in the license_plates index table."""
    if not plate_text:
        return
    norm_plate = normalize_plate(plate_text)
    if not norm_plate:
        return

    plate_record = db.execute(
        select(LicensePlate).where(LicensePlate.plate_text == norm_plate)
    ).scalars().first()

    now = datetime.now(timezone.utc)
    if plate_record:
        if confidence and (not plate_record.confidence or confidence > plate_record.confidence):
            plate_record.confidence = confidence
        if plate_status and plate_status != "unknown":
            plate_record.plate_status = plate_status
        if vehicle_class:
            plate_record.vehicle_class = vehicle_class
        if camera_id:
            plate_record.last_camera_id = camera_id
        plate_record.last_seen_timestamp = now
    else:
        plate_record = LicensePlate(
            plate_text=norm_plate,
            plate_status=plate_status or "unknown",
            confidence=confidence,
            vehicle_class=vehicle_class,
            last_camera_id=camera_id,
            last_seen_timestamp=now,
        )
        db.add(plate_record)
    db.flush()


def _apply_track_update(db: Session, obs: VehicleObservation, t: VehicleTrackInput, resolved_gv_id: Optional[str]) -> None:
    obs.vehicle_class = t.vehicle_class
    has_incoming_plate = bool(t.plate_text and t.plate_text.strip())
    if has_incoming_plate:
        existing_reliable = is_reliable_plate(
            plate_text=obs.plate_text,
            plate_status=obs.plate_status,
            plate_confidence=obs.plate_confidence,
            best_ocr_confidence=obs.best_ocr_confidence,
            valid_observation_count=obs.valid_observation_count,
        ) if obs.plate_text else False

        if not obs.plate_text or (resolved_gv_id is not None) or not existing_reliable:
            obs.plate_text = t.plate_text.strip()
            obs.plate_status = t.plate_status or "unknown"
            obs.plate_confidence = t.plate_confidence
            obs.best_ocr_confidence = t.best_ocr_confidence
    elif not obs.plate_text:
        obs.plate_status = t.plate_status or "unknown"
        obs.plate_confidence = t.plate_confidence

    obs.observation_count = t.observation_count or obs.observation_count or 0
    obs.valid_observation_count = t.valid_observation_count or obs.valid_observation_count or 0
    obs.last_bbox = t.last_bbox or obs.last_bbox
    obs.detector_confidence = t.detector_confidence or obs.detector_confidence
    obs.first_seen_frame = t.first_seen_frame or obs.first_seen_frame
    obs.last_seen_frame = t.last_seen_frame or obs.last_seen_frame

    if resolved_gv_id:
        obs.global_vehicle_id = resolved_gv_id
    elif not obs.global_vehicle_id and obs.plate_text:
        if is_reliable_plate(
            plate_text=obs.plate_text,
            plate_status=obs.plate_status,
            plate_confidence=obs.plate_confidence,
            best_ocr_confidence=obs.best_ocr_confidence,
            valid_observation_count=obs.valid_observation_count,
        ):
            gv = _find_or_create_global_vehicle(
                db=db,
                plate_text=obs.plate_text,
                vehicle_class=obs.vehicle_class or t.vehicle_class,
                confidence=obs.best_ocr_confidence or obs.plate_confidence,
            )
            obs.global_vehicle_id = gv.global_vehicle_id


def ingest_tracks(
    db: Session,
    camera_id: str,
    tracks: List[VehicleTrackInput],
    commit: bool = True,
    job_id: Optional[str] = None,
) -> int:
    """
    Ingest a batch of vehicle tracks observed at a camera node.
    When job_id is provided, durability & concurrency idempotency are enforced
    via DB uniqueness on (job_id, camera_id, track_id) WHERE job_id IS NOT NULL.
    Legacy rows (job_id IS NULL) remain untouched and distinct.
    """
    _ensure_camera_exists(db, camera_id)
    stored_count = 0

    for t in tracks:
        if job_id is not None:
            obs = db.execute(
                select(VehicleObservation).where(
                    VehicleObservation.job_id == job_id,
                    VehicleObservation.camera_id == camera_id,
                    VehicleObservation.track_id == t.track_id,
                )
            ).scalars().first()
        else:
            # Legacy single-stream upsert by (camera_id, track_id) for jobless rows only
            obs = db.execute(
                select(VehicleObservation).where(
                    VehicleObservation.job_id.is_(None),
                    VehicleObservation.camera_id == camera_id,
                    VehicleObservation.track_id == t.track_id,
                )
            ).scalars().first()

        reliable = is_reliable_plate(
            plate_text=t.plate_text,
            plate_status=t.plate_status,
            plate_confidence=t.plate_confidence,
            best_ocr_confidence=t.best_ocr_confidence,
            valid_observation_count=t.valid_observation_count,
        )

        resolved_gv_id = None
        if reliable and t.plate_text and t.plate_text.strip():
            gv = _find_or_create_global_vehicle(
                db=db,
                plate_text=t.plate_text.strip(),
                vehicle_class=t.vehicle_class,
                confidence=t.best_ocr_confidence or t.plate_confidence,
            )
            resolved_gv_id = gv.global_vehicle_id

        if obs:
            _apply_track_update(db, obs, t, resolved_gv_id)
        else:
            obs = VehicleObservation(
                job_id=job_id,
                camera_id=camera_id,
                track_id=t.track_id,
                global_vehicle_id=resolved_gv_id,
                vehicle_class=t.vehicle_class,
                plate_text=t.plate_text.strip() if (t.plate_text and t.plate_text.strip()) else None,
                plate_status=t.plate_status or "unknown",
                plate_confidence=t.plate_confidence,
                observation_count=t.observation_count or 0,
                valid_observation_count=t.valid_observation_count or 0,
                best_ocr_confidence=t.best_ocr_confidence,
                last_bbox=t.last_bbox,
                detector_confidence=t.detector_confidence,
                first_seen_frame=t.first_seen_frame,
                last_seen_frame=t.last_seen_frame,
            )
            if job_id is not None:
                try:
                    with db.begin_nested():
                        db.add(obs)
                        db.flush()
                except IntegrityError:
                    # Concurrent ingestion won the race on (job_id, camera_id, track_id); update existing row
                    existing = db.execute(
                        select(VehicleObservation).where(
                            VehicleObservation.job_id == job_id,
                            VehicleObservation.camera_id == camera_id,
                            VehicleObservation.track_id == t.track_id,
                        )
                    ).scalars().first()
                    if existing is None:
                        raise
                    _apply_track_update(db, existing, t, resolved_gv_id)
            else:
                db.add(obs)

        stored_count += 1

        if t.plate_text and t.plate_text.strip():
            _sync_license_plate(
                db,
                plate_text=t.plate_text.strip(),
                plate_status=t.plate_status,
                confidence=t.best_ocr_confidence or t.plate_confidence,
                vehicle_class=t.vehicle_class,
                camera_id=camera_id,
            )

    if commit:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    else:
        db.flush()
    return stored_count


def ingest_matches(db: Session, matches: List[CrossCameraMatchInput], commit: bool = True) -> int:
    """Ingest cross-camera Re-ID match pairs."""
    stored_count = 0
    transitions_map: Dict[Tuple[str, str], int] = {}

    for m in matches:
        _ensure_camera_exists(db, m.camera_a)
        _ensure_camera_exists(db, m.camera_b)

        existing_list = db.execute(
            select(CrossCameraMatch).where(
                CrossCameraMatch.camera_a == m.camera_a,
                CrossCameraMatch.track_a == m.track_a,
                CrossCameraMatch.camera_b == m.camera_b,
                CrossCameraMatch.track_b == m.track_b,
            )
        ).scalars().all()

        if existing_list:
            existing = existing_list[0]
            existing.reid_similarity = m.reid_similarity if m.reid_similarity is not None else 0.0
            existing.plate_match = m.plate_match if m.plate_match is not None else False
            existing.class_match = m.class_match if m.class_match is not None else False
            existing.available_evidence = m.available_evidence
            existing.match_score = m.match_score
            existing.threshold = m.threshold
            existing.matched = m.matched
            for dup in existing_list[1:]:
                db.delete(dup)
        else:
            record = CrossCameraMatch(
                camera_a=m.camera_a,
                track_a=m.track_a,
                camera_b=m.camera_b,
                track_b=m.track_b,
                reid_similarity=m.reid_similarity if m.reid_similarity is not None else 0.0,
                plate_match=m.plate_match if m.plate_match is not None else False,
                class_match=m.class_match if m.class_match is not None else False,
                available_evidence=m.available_evidence,
                match_score=m.match_score,
                threshold=m.threshold,
                matched=m.matched,
            )
            db.add(record)

        stored_count += 1

        # Track transitions for matched pairs across different cameras
        if m.matched and m.camera_a != m.camera_b:
            pair = (m.camera_a, m.camera_b)
            transitions_map[pair] = transitions_map.get(pair, 0) + 1

    # Batch update camera transitions without duplicate key violations
    for (from_cam, to_cam), count in transitions_map.items():
        trans = db.execute(
            select(CameraTransition).where(
                CameraTransition.from_camera == from_cam,
                CameraTransition.to_camera == to_cam,
            )
        ).scalars().first()
        if trans:
            trans.transition_count = max(trans.transition_count, count)
        else:
            trans = CameraTransition(
                from_camera=from_cam,
                to_camera=to_cam,
                transition_count=count,
                avg_duration_seconds=0.0,
                distance_meters=0.0,
            )
            db.add(trans)

    if commit:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    else:
        db.flush()
    return stored_count


def ingest_global_vehicles(db: Session, vehicles: List[GlobalVehicleInput], commit: bool = True) -> int:
    """Ingest canonical global vehicles and link observations."""
    stored_count = 0
    for gv_in in vehicles:
        gv = db.get(GlobalVehicle, gv_in.global_vehicle_id)
        if gv:
            gv.vehicle_class = gv_in.vehicle_class
            gv.plate_text = gv_in.plate_text
            gv.match_confidence = gv_in.match_confidence
        else:
            gv = GlobalVehicle(
                global_vehicle_id=gv_in.global_vehicle_id,
                vehicle_class=gv_in.vehicle_class,
                plate_text=gv_in.plate_text,
                match_confidence=gv_in.match_confidence,
            )
            db.add(gv)
        stored_count += 1
        db.flush()

        # Link observations
        if gv_in.observations:
            for obs_ref in gv_in.observations:
                _ensure_camera_exists(db, obs_ref.camera_id)
                obs = db.execute(
                    select(VehicleObservation).where(
                        VehicleObservation.camera_id == obs_ref.camera_id,
                        VehicleObservation.track_id == obs_ref.track_id,
                    )
                ).scalars().first()
                if obs:
                    obs.global_vehicle_id = gv.global_vehicle_id
                else:
                    # Create placeholder observation linked to global vehicle
                    new_obs = VehicleObservation(
                        camera_id=obs_ref.camera_id,
                        track_id=obs_ref.track_id,
                        global_vehicle_id=gv.global_vehicle_id,
                        vehicle_class=gv_in.vehicle_class,
                        plate_text=gv_in.plate_text,
                    )
                    db.add(new_obs)

        if gv_in.plate_text:
            _sync_license_plate(
                db,
                plate_text=gv_in.plate_text,
                confidence=gv_in.match_confidence,
                vehicle_class=gv_in.vehicle_class,
            )

    if commit:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    else:
        db.flush()
    return stored_count


def ingest_trajectories(db: Session, trajectories: List[TrajectoryInput], commit: bool = True) -> int:
    """Ingest spatial trajectories with constituent camera segments."""
    stored_count = 0
    for traj_in in trajectories:
        # Ensure parent GlobalVehicle exists
        gv = db.get(GlobalVehicle, traj_in.global_vehicle_id)
        if not gv:
            gv = GlobalVehicle(
                global_vehicle_id=traj_in.global_vehicle_id,
                vehicle_class=traj_in.vehicle_class,
                plate_text=traj_in.plate_text,
            )
            db.add(gv)
            db.flush()

        # Remove previous trajectories for this vehicle to update with newest
        existing_trajs = db.execute(
            select(VehicleTrajectory).where(
                VehicleTrajectory.global_vehicle_id == traj_in.global_vehicle_id
            )
        ).scalars().all()
        for et in existing_trajs:
            db.delete(et)
        if existing_trajs:
            db.flush()

        traj = VehicleTrajectory(
            global_vehicle_id=traj_in.global_vehicle_id,
            vehicle_class=traj_in.vehicle_class,
            plate_text=traj_in.plate_text or (gv.plate_text if gv else None),
            camera_sequence=traj_in.camera_sequence,
            total_distance_meters=traj_in.total_distance_meters,
            total_travel_time_seconds=traj_in.total_travel_time_seconds,
            average_speed_kmh=traj_in.average_speed_kmh,
        )
        db.add(traj)
        db.flush()

        if traj_in.segments:
            for seg_in in traj_in.segments:
                _ensure_camera_exists(db, seg_in.from_camera)
                _ensure_camera_exists(db, seg_in.to_camera)
                seg = TrajectorySegment(
                    trajectory_id=traj.id,
                    from_camera=seg_in.from_camera,
                    to_camera=seg_in.to_camera,
                    from_timestamp=seg_in.from_timestamp,
                    to_timestamp=seg_in.to_timestamp,
                    distance_meters=seg_in.distance_meters,
                    cumulative_distance_meters=seg_in.cumulative_distance_meters,
                    travel_time_seconds=seg_in.travel_time_seconds,
                    average_speed_kmh=seg_in.average_speed_kmh,
                    speed_limit_kmh=seg_in.speed_limit_kmh,
                    minimum_feasible_time_seconds=seg_in.minimum_feasible_time_seconds,
                    travel_time_feasible=seg_in.travel_time_feasible,
                    bearing_degrees=seg_in.bearing_degrees,
                    direction=seg_in.direction,
                    match_score=seg_in.match_score,
                    reid_similarity=seg_in.reid_similarity,
                    available_evidence=seg_in.available_evidence,
                )
                db.add(seg)

        if traj_in.plate_text:
            _sync_license_plate(
                db,
                plate_text=traj_in.plate_text,
                vehicle_class=traj_in.vehicle_class,
            )

        stored_count += 1

    if commit:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    else:
        db.flush()
    return stored_count


def ingest_predictions(db: Session, predictions: List[RoutePredictionInput], commit: bool = True) -> int:
    """Ingest next-camera destination route predictions."""
    stored_count = 0
    for pred_in in predictions:
        gv = db.get(GlobalVehicle, pred_in.global_vehicle_id)
        if not gv:
            gv = GlobalVehicle(
                global_vehicle_id=pred_in.global_vehicle_id,
                vehicle_class=pred_in.vehicle_class,
            )
            db.add(gv)
            db.flush()

        _ensure_camera_exists(db, pred_in.current_camera)

        existing_list = db.execute(
            select(RoutePrediction).where(
                RoutePrediction.global_vehicle_id == pred_in.global_vehicle_id,
                RoutePrediction.current_camera == pred_in.current_camera,
            )
        ).scalars().all()

        if existing_list:
            existing = existing_list[0]
            existing.vehicle_class = pred_in.vehicle_class
            existing.prediction_available = pred_in.prediction_available
            existing.predictions = [p.model_dump() for p in pred_in.predictions]
            for dup in existing_list[1:]:
                db.delete(dup)
        else:
            record = RoutePrediction(
                global_vehicle_id=pred_in.global_vehicle_id,
                current_camera=pred_in.current_camera,
                vehicle_class=pred_in.vehicle_class,
                prediction_available=pred_in.prediction_available,
                predictions=[p.model_dump() for p in pred_in.predictions],
            )
            db.add(record)
        stored_count += 1

    if commit:
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise
    else:
        db.flush()
    return stored_count


def ingest_unified(db: Session, payload: UnifiedAIIngestPayload) -> Dict[str, Any]:
    """Process all AI outputs in a single transaction-safe call."""
    counts = {
        "tracks": 0,
        "matches": 0,
        "global_vehicles": 0,
        "trajectories": 0,
        "predictions": 0,
    }

    try:
        if payload.tracks and payload.camera_id:
            counts["tracks"] = ingest_tracks(db, payload.camera_id, payload.tracks, commit=False)
        if payload.matches:
            counts["matches"] = ingest_matches(db, payload.matches, commit=False)
        if payload.global_vehicles:
            counts["global_vehicles"] = ingest_global_vehicles(db, payload.global_vehicles, commit=False)
        if payload.trajectories:
            counts["trajectories"] = ingest_trajectories(db, payload.trajectories, commit=False)
        if payload.predictions:
            counts["predictions"] = ingest_predictions(db, payload.predictions, commit=False)
        db.commit()
        return counts
    except Exception:
        db.rollback()
        raise
