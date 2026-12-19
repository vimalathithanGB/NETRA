"""Vehicle records, matches, predictions, and trajectory API routes."""
from datetime import datetime, timezone
from typing import List, Optional, Tuple
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session, selectinload
from sqlalchemy import select, func, exists, or_, and_

from app.db.session import get_db
from app.models.entities import (
    CrossCameraMatch,
    GlobalVehicle,
    RoutePrediction,
    VehicleObservation,
)
from app.schemas.frontend import VehicleTrajectoryResponse
from app.services.trajectory_service import get_vehicle_trajectory_by_plate

router = APIRouter(prefix="/vehicles", tags=["Vehicles"])


def _parse_iso_dt(value: Optional[str], end_of_day: bool = False) -> Optional[datetime]:
    if not value or not value.strip():
        return None
    raw = value.strip()
    try:
        if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
            dt = datetime.fromisoformat(raw)
            if end_of_day:
                dt = dt.replace(hour=23, minute=59, second=59, microsecond=999999)
            return dt.replace(tzinfo=timezone.utc)
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid ISO date/datetime parameter '{value}'.",
        ) from exc


def _resolve_global_vehicle(db: Session, id_or_plate: str) -> Optional[GlobalVehicle]:
    raw = id_or_plate.strip()
    if not raw:
        return None
    gv = db.get(GlobalVehicle, raw)
    if gv:
        return gv
    norm_q = raw.replace(" ", "").replace("-", "").replace("_", "").upper()
    gvs = db.execute(
        select(GlobalVehicle).where(
            or_(
                GlobalVehicle.plate_text.ilike(raw),
                func.upper(func.replace(func.replace(func.replace(GlobalVehicle.plate_text, " ", ""), "-", ""), "_", "")) == norm_q,
            )
        )
    ).scalars().first()
    if gvs:
        return gvs
    obs = db.execute(
        select(VehicleObservation).where(
            VehicleObservation.global_vehicle_id.isnot(None),
            VehicleObservation.plate_text.isnot(None),
            func.upper(func.replace(func.replace(func.replace(VehicleObservation.plate_text, " ", ""), "-", ""), "_", "")) == norm_q,
        )
    ).scalars().first()
    return db.get(GlobalVehicle, obs.global_vehicle_id) if obs and obs.global_vehicle_id else None


@router.get("/{plate}/trajectory", response_model=VehicleTrajectoryResponse)
def get_trajectory(plate: str, db: Session = Depends(get_db)):
    """Retrieve multi-camera trajectory for a specific vehicle license plate or Global ID."""
    trajectory = get_vehicle_trajectory_by_plate(db, plate)
    if not trajectory:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"No trajectory found for vehicle {plate}",
        )
    return trajectory


@router.get("/{id_or_plate}/matches")
def get_vehicle_matches(id_or_plate: str, db: Session = Depends(get_db)):
    """Retrieve stored cross-camera Re-ID match evidence for a vehicle."""
    try:
        gv = _resolve_global_vehicle(db, id_or_plate)
        if not gv:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Vehicle '{id_or_plate}' not found.",
            )
        obs_pairs = db.execute(
            select(VehicleObservation.camera_id, VehicleObservation.track_id).where(
                VehicleObservation.global_vehicle_id == gv.global_vehicle_id
            )
        ).all()

        pair_filters = [CrossCameraMatch.global_vehicle_id == gv.global_vehicle_id]
        for cam_id, tid in obs_pairs:
            pair_filters.append(and_(CrossCameraMatch.camera_a == cam_id, CrossCameraMatch.track_a == tid))
            pair_filters.append(and_(CrossCameraMatch.camera_b == cam_id, CrossCameraMatch.track_b == tid))

        matches = db.execute(
            select(CrossCameraMatch)
            .where(or_(*pair_filters))
            .order_by(CrossCameraMatch.match_score.desc(), CrossCameraMatch.id.asc())
        ).scalars().all()

        return {
            "vehicle_id": gv.global_vehicle_id,
            "plate_text": gv.plate_text,
            "storage_source": "database",
            "data_origin": "unknown",
            "matches": [
                {
                    "id": m.id,
                    "camera_a": m.camera_a,
                    "track_a": m.track_a,
                    "camera_b": m.camera_b,
                    "track_b": m.track_b,
                    "global_vehicle_id": m.global_vehicle_id,
                    "reid_similarity": m.reid_similarity,
                    "plate_match": m.plate_match,
                    "class_match": m.class_match,
                    "available_evidence": m.available_evidence or [],
                    "match_score": m.match_score,
                    "threshold": m.threshold,
                    "matched": m.matched,
                    "created_at": m.created_at.isoformat() if hasattr(m.created_at, "isoformat") else None,
                }
                for m in matches
            ],
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading cross-camera matches.",
        ) from exc


@router.get("/{id_or_plate}/predictions")
def get_vehicle_predictions(id_or_plate: str, db: Session = Depends(get_db)):
    """Retrieve stored route predictions for a vehicle (never fabricates predictions)."""
    try:
        gv = _resolve_global_vehicle(db, id_or_plate)
        if not gv:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Vehicle '{id_or_plate}' not found.",
            )
        rows = db.execute(
            select(RoutePrediction)
            .where(RoutePrediction.global_vehicle_id == gv.global_vehicle_id)
            .order_by(RoutePrediction.id.desc())
        ).scalars().all()
        latest = rows[0] if rows else None
        return {
            "vehicle_id": gv.global_vehicle_id,
            "plate_text": gv.plate_text,
            "storage_source": "database",
            "data_origin": "unknown",
            "prediction_available": bool(latest and latest.prediction_available),
            "current_camera": latest.current_camera if latest else None,
            "predictions": latest.predictions if latest else [],
            "created_at": latest.created_at.isoformat() if (latest and hasattr(latest.created_at, "isoformat")) else None,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading route predictions.",
        ) from exc


@router.get("")
def list_global_vehicles(
    response: Response,
    search: Optional[str] = None,
    camera_id: Optional[str] = None,
    vehicle_class: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    include_meta: bool = False,
    db: Session = Depends(get_db),
):
    """List canonical global vehicles with SQL-side filtering, pagination total, and eager loading."""
    dt_from = _parse_iso_dt(date_from, end_of_day=False)
    dt_to = _parse_iso_dt(date_to, end_of_day=True)

    try:
        filters = []
        if search and search.strip():
            raw_q = search.strip()
            norm_q = raw_q.replace(" ", "").replace("-", "").replace("_", "").upper()

            def _sql_norm(col):
                return func.upper(
                    func.replace(func.replace(func.replace(col, " ", ""), "-", ""), "_", "")
                )

            obs_match = exists(
                select(1).where(
                    VehicleObservation.global_vehicle_id == GlobalVehicle.global_vehicle_id,
                    VehicleObservation.plate_text.isnot(None),
                    _sql_norm(VehicleObservation.plate_text).contains(norm_q),
                )
            )
            filters.append(
                GlobalVehicle.global_vehicle_id.ilike(f"%{raw_q}%")
                | GlobalVehicle.plate_text.ilike(f"%{raw_q}%")
                | (GlobalVehicle.plate_text.isnot(None) & _sql_norm(GlobalVehicle.plate_text).contains(norm_q))
                | obs_match
            )

        if camera_id and camera_id.strip() and camera_id.strip().lower() != "all":
            cam_clean = camera_id.strip()
            filters.append(
                exists(
                    select(1).where(
                        VehicleObservation.global_vehicle_id == GlobalVehicle.global_vehicle_id,
                        VehicleObservation.camera_id == cam_clean,
                    )
                )
            )

        if vehicle_class and vehicle_class.strip() and vehicle_class.strip().lower() != "all":
            filters.append(func.lower(GlobalVehicle.vehicle_class) == vehicle_class.strip().lower())

        if dt_from is not None:
            filters.append(
                exists(
                    select(1).where(
                        VehicleObservation.global_vehicle_id == GlobalVehicle.global_vehicle_id,
                        VehicleObservation.created_at >= dt_from,
                    )
                )
            )
        if dt_to is not None:
            filters.append(
                exists(
                    select(1).where(
                        VehicleObservation.global_vehicle_id == GlobalVehicle.global_vehicle_id,
                        VehicleObservation.created_at <= dt_to,
                    )
                )
            )

        query = (
            select(GlobalVehicle, func.count(GlobalVehicle.global_vehicle_id).over().label("_total_count"))
            .options(
                selectinload(GlobalVehicle.observations).selectinload(VehicleObservation.camera)
            )
        )
        if filters:
            query = query.where(*filters)

        rows = db.execute(
            query.order_by(GlobalVehicle.global_vehicle_id).offset(skip).limit(limit)
        ).all()

        if rows:
            total = int(rows[0][1] or 0)
            vehicles = [r[0] for r in rows]
        elif skip > 0:
            count_stmt = select(func.count(GlobalVehicle.global_vehicle_id))
            if filters:
                count_stmt = count_stmt.where(*filters)
            total = int(db.scalar(count_stmt) or 0)
            vehicles = []
        else:
            total = 0
            vehicles = []

        response.headers["X-Total-Count"] = str(total)

        res = []
        for v in vehicles:
            obs_sorted = sorted(v.observations, key=lambda o: (o.created_at or o.id)) if v.observations else []
            obs_cams = []
            for o in obs_sorted:
                if o.camera_id not in obs_cams:
                    obs_cams.append(o.camera_id)

            obs_plate = next((o.plate_text for o in obs_sorted if o.plate_text), None)
            first_cam = obs_cams[0] if obs_cams else None
            last_cam = obs_cams[-1] if obs_cams else None

            timeline = []
            for idx, o in enumerate(obs_sorted):
                road = o.camera.road_name if o.camera and o.camera.road_name else (o.camera.location_name if o.camera else None)
                time_str = o.created_at.strftime("%H:%M:%S") if (o.created_at and hasattr(o.created_at, "strftime")) else (f"Frame {o.first_seen_frame}" if o.first_seen_frame is not None else None)
                status_text = "First Detection" if idx == 0 else ("Last Seen" if idx == len(obs_sorted) - 1 else "Detected")
                raw_ocr = o.best_ocr_confidence if o.best_ocr_confidence is not None else o.plate_confidence
                timeline.append({
                    "camera_id": o.camera_id,
                    "camera_name": o.camera.name if o.camera else o.camera_id,
                    "road_name": road or "Corridor Node",
                    "timestamp": time_str,
                    "first_seen_frame": o.first_seen_frame,
                    "last_seen_frame": o.last_seen_frame,
                    "status": status_text,
                    "ocr_confidence": None,
                    "raw_ocr_confidence": raw_ocr,
                    "ocr_confidence_scale": "unverified" if raw_ocr is not None else "unavailable",
                    "confidence": raw_ocr,
                    "confidence_scale": "unverified" if raw_ocr is not None else "unavailable",
                })

            res.append({
                "global_vehicle_id": v.global_vehicle_id,
                "vehicle_class": v.vehicle_class,
                "plate_text": v.plate_text or obs_plate,
                "match_confidence": v.match_confidence,
                "match_confidence_scale": "unverified" if v.match_confidence is not None else "unavailable",
                "camera_observations": obs_cams,
                "first_seen_cam": first_cam,
                "last_seen_cam": last_cam,
                "camera_count": len(obs_cams),
                "timeline": timeline,
                "created_at": v.created_at.isoformat() if (v.created_at and hasattr(v.created_at, "isoformat")) else None,
            })

        if include_meta:
            return {"items": res, "total": total, "skip": skip, "limit": limit}
        return res
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading vehicles.",
        ) from exc
