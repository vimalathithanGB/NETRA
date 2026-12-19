"""Traffic Intelligence and Analytics API Routes.

Exposes verified AI-generated traffic flow, OD matrix, transition probabilities,
density heatmaps, and vehicle class statistics for NETRA Dashboard.
"""
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Any, List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import select, func

from app.db.session import get_db
from app.models.entities import (
    Camera,
    GlobalVehicle,
    VehicleObservation,
    CameraTransition,
    VehicleTrajectory,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/analytics", tags=["Analytics"])

# Global memory cache for live ingested analytics
_analytics_cache: Dict[str, Any] = {}


def _get_project_root() -> Path:
    return Path(__file__).resolve().parent.parent.parent.parent.parent


def _load_analytics_checkpoint() -> Optional[Dict[str, Any]]:
    """Try loading the real AI analytics checkpoint from runs/ directory."""
    runs_dir = _get_project_root() / "runs" / "analytics"
    summary_file = runs_dir / "traffic_analytics_summary.json"
    if summary_file.exists():
        try:
            with open(summary_file, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            logger.warning(f"Error reading analytics summary file: {e}")
    return None


_KNOWN_SEED_GV_IDS = (
    "GV-TN-38-AB1234",
    "GV-DL-04-C8891",
    "GV-HR-26-DK5092",
    "GV-UP-16-F3301",
)


def _classify_db_data_origin(db: Session, total_obs: int, total_gv: int, total_traj: int) -> tuple[str, Optional[bool], str]:
    """
    Separate storage source ('database') from data origin ('simulated' | 'mixed' | 'unknown').
    Never infers 'real' merely from DB storage or job_id presence.
    """
    if total_obs == 0 and total_gv == 0 and total_traj == 0:
        return "unknown", None, "No observations or vehicles stored in database."

    sim_cam_obs = db.scalar(
        select(func.count(VehicleObservation.id))
        .join(Camera, Camera.id == VehicleObservation.camera_id)
        .where(Camera.road_name.ilike("SIMULATED_%"))
    ) or 0
    seed_traj_count = db.scalar(
        select(func.count(VehicleTrajectory.id)).where(
            VehicleTrajectory.global_vehicle_id.in_(_KNOWN_SEED_GV_IDS)
        )
    ) or 0

    has_known_sim = (sim_cam_obs > 0) or (seed_traj_count > 0)
    all_known_sim = (
        (total_obs == 0 or sim_cam_obs == total_obs)
        and (total_traj == 0 or seed_traj_count == total_traj)
        and has_known_sim
    )

    if all_known_sim:
        return (
            "simulated",
            True,
            "All database records match known seeded/simulated markers.",
        )
    if has_known_sim:
        return (
            "mixed",
            None,
            "Database contains known seeded/simulated records alongside unlabelled historical or test-job observations (origin not independently verified).",
        )
    return (
        "unknown",
        None,
        "Stored in database without verified real-world vs. test-video origin metadata.",
    )


def _parse_iso(value: Optional[str], end_of_day: bool = False) -> Optional[datetime]:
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


@router.get("/summary")
def get_analytics_summary(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    camera_id: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """
    Retrieve comprehensive traffic analytics summary.
    Prioritizes real database records first; separates storage_source from data_origin
    so 'loaded from database' is never conflated with 'real, non-simulated'.
    Supports optional date_from, date_to, and camera_id SQL filters and DB-backed time_series_statistics.
    """
    dt_from = _parse_iso(date_from, end_of_day=False)
    dt_to = _parse_iso(date_to, end_of_day=True)
    cam_clean = camera_id.strip() if camera_id and camera_id.strip() else None

    obs_filters: List[Any] = []
    if dt_from is not None:
        obs_filters.append(VehicleObservation.created_at >= dt_from)
    if dt_to is not None:
        obs_filters.append(VehicleObservation.created_at <= dt_to)
    if cam_clean is not None:
        obs_filters.append(VehicleObservation.camera_id == cam_clean)

    try:
        unfiltered_gv = db.scalar(select(func.count(GlobalVehicle.global_vehicle_id))) or 0
        unfiltered_obs = db.scalar(select(func.count(VehicleObservation.id))) or 0
        total_traj = db.scalar(select(func.count(VehicleTrajectory.id))) or 0
        cameras = db.execute(select(Camera)).scalars().all()
        transitions = db.execute(select(CameraTransition)).scalars().all()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading analytics.",
        ) from exc

    if unfiltered_obs > 0 or unfiltered_gv > 0 or total_traj > 0:
        if obs_filters:
            total_obs = db.scalar(select(func.count(VehicleObservation.id)).where(*obs_filters)) or 0
            total_gv = (
                db.scalar(
                    select(func.count(func.distinct(VehicleObservation.global_vehicle_id))).where(
                        *obs_filters, VehicleObservation.global_vehicle_id.isnot(None)
                    )
                )
                or 0
            )
        else:
            total_obs = unfiltered_obs
            total_gv = unfiltered_gv

        data_origin, is_simulated, provenance_note = _classify_db_data_origin(
            db, unfiltered_obs, unfiltered_gv, total_traj
        )

        obs_counts_by_cam = {
            cam_id: int(cnt)
            for cam_id, cnt in db.execute(
                select(VehicleObservation.camera_id, func.count(VehicleObservation.id))
                .where(*obs_filters)
                .group_by(VehicleObservation.camera_id)
            ).all()
        }
        gv_counts_by_cam = {
            cam_id: int(cnt)
            for cam_id, cnt in db.execute(
                select(VehicleObservation.camera_id, func.count(func.distinct(VehicleObservation.global_vehicle_id)))
                .where(*obs_filters, VehicleObservation.global_vehicle_id.isnot(None))
                .group_by(VehicleObservation.camera_id)
            ).all()
        }
        multi_cam_subq = (
            select(VehicleObservation.global_vehicle_id)
            .where(*obs_filters, VehicleObservation.global_vehicle_id.isnot(None))
            .group_by(VehicleObservation.global_vehicle_id)
            .having(func.count(func.distinct(VehicleObservation.camera_id)) >= 2)
            .subquery()
        )
        multi_camera_vehicles = db.scalar(select(func.count()).select_from(multi_cam_subq)) or 0

        cameras_for_stats = [c for c in cameras if not cam_clean or c.id == cam_clean]
        camera_stats = {}
        heatmap_stats = []
        for cam in cameras_for_stats:
            obs_count = obs_counts_by_cam.get(cam.id, 0)
            uniq_gv = gv_counts_by_cam.get(cam.id, 0)
            camera_stats[cam.id] = {
                "camera_id": cam.id,
                "total_observations": obs_count,
                "unique_global_vehicles": uniq_gv,
                "name": cam.name,
                "latitude": cam.latitude,
                "longitude": cam.longitude,
            }
            heatmap_stats.append({
                "camera_id": cam.id,
                "latitude": cam.latitude,
                "longitude": cam.longitude,
                "road_name": cam.name,
                "vehicle_count": obs_count,
                "traffic_intensity": min(1.0, obs_count / 50.0) if obs_count else 0.0,
            })

        class_rows = db.execute(
            select(VehicleObservation.vehicle_class, func.count(VehicleObservation.id))
            .where(*obs_filters)
            .group_by(VehicleObservation.vehicle_class)
        ).all()
        vehicle_class_stats = {
            str(cls_name): int(cnt) for cls_name, cnt in class_rows if cls_name
        }

        time_series_statistics: List[Dict[str, Any]] = []
        min_max_row = db.execute(
            select(func.min(VehicleObservation.created_at), func.max(VehicleObservation.created_at))
            .where(*obs_filters, VehicleObservation.created_at.isnot(None))
        ).first()
        if min_max_row and min_max_row[0] is not None and min_max_row[1] is not None:
            min_ts, max_ts = min_max_row[0], min_max_row[1]
            span_seconds = max(0.0, (max_ts - min_ts).total_seconds())
            granularity = "minute" if span_seconds <= 3 * 3600 else "hour"
            dialect_name = db.bind.dialect.name if db.bind is not None else "postgresql"
            if dialect_name == "sqlite":
                fmt = "%Y-%m-%dT%H:%M:00Z" if granularity == "minute" else "%Y-%m-%dT%H:00:00Z"
                bucket_expr = func.strftime(fmt, VehicleObservation.created_at)
            else:
                bucket_expr = func.date_trunc(granularity, VehicleObservation.created_at)

            ts_rows = db.execute(
                select(
                    bucket_expr.label("bucket"),
                    func.count(VehicleObservation.id).label("obs_cnt"),
                    func.count(func.distinct(VehicleObservation.global_vehicle_id)).label("gv_cnt"),
                )
                .where(*obs_filters, VehicleObservation.created_at.isnot(None))
                .group_by(bucket_expr)
                .order_by(bucket_expr.asc())
            ).all()

            for bucket_val, obs_cnt, gv_cnt in ts_rows:
                bucket_str = bucket_val.isoformat() if hasattr(bucket_val, "isoformat") else str(bucket_val)
                time_series_statistics.append({
                    "timestamp": bucket_str,
                    "bucket_start": bucket_str,
                    "granularity": granularity,
                    "total_observations": int(obs_cnt or 0),
                    "unique_global_vehicles": int(gv_cnt or 0),
                })

        route_densities = [
            {
                "from_camera": t.from_camera,
                "to_camera": t.to_camera,
                "vehicle_count": t.transition_count,
            }
            for t in transitions
        ]

        cams = [cam.id for cam in cameras]
        matrix = {c1: {c2: 0 for c2 in cams} for c1 in cams}
        origin_counts = {c: 0 for c in cams}
        dest_counts = {c: 0 for c in cams}
        total_trips = 0
        for t in transitions:
            if t.from_camera in matrix and t.to_camera in matrix[t.from_camera]:
                matrix[t.from_camera][t.to_camera] = t.transition_count
                origin_counts[t.from_camera] += t.transition_count
                dest_counts[t.to_camera] += t.transition_count
                total_trips += t.transition_count

        od_stats = {
            "cameras": cams,
            "matrix": matrix,
            "origin_counts": origin_counts,
            "destination_counts": dest_counts,
            "total_trips": total_trips,
        }

        return {
            "dataset_type": "database_aggregated",
            "storage_source": "database",
            "data_origin": data_origin,
            "provenance": data_origin,
            "is_simulated": is_simulated,
            "provenance_note": provenance_note,
            "total_global_vehicles": total_gv,
            "total_observations": total_obs,
            "total_trajectories": total_traj,
            "multi_camera_vehicles": multi_camera_vehicles,
            "vehicle_class_statistics": vehicle_class_stats,
            "camera_statistics": camera_stats,
            "heatmap_statistics": heatmap_stats,
            "od_statistics": od_stats,
            "route_statistics": {
                "route_densities": route_densities,
                "total_transitions": sum(t.transition_count for t in transitions),
            },
            "time_series_statistics": time_series_statistics,
            "filters_applied": {
                "date_from": date_from,
                "date_to": date_to,
                "camera_id": cam_clean,
            },
        }

    if _analytics_cache:
        cached = dict(_analytics_cache)
        ds = str(cached.get("dataset_type") or "unknown").lower()
        origin = "simulated" if "simulated" in ds else "unknown"
        cached["storage_source"] = "memory_cache"
        cached["data_origin"] = origin
        cached["provenance"] = origin
        cached["is_simulated"] = True if origin == "simulated" else None
        return cached

    disk_summary = _load_analytics_checkpoint()
    if disk_summary:
        summary = dict(disk_summary)
        ds = str(summary.get("dataset_type") or "unknown").lower()
        origin = "simulated" if "simulated" in ds else "unknown"
        summary["storage_source"] = "checkpoint_file"
        summary["data_origin"] = origin
        summary["provenance"] = origin
        summary["is_simulated"] = True if origin == "simulated" else None
        summary["provenance_note"] = "Loaded from local analytics checkpoint file."
        return summary

    return {
        "dataset_type": "database_aggregated",
        "storage_source": "database",
        "data_origin": "unknown",
        "provenance": "unknown",
        "is_simulated": None,
        "provenance_note": "Database contains no observations or vehicles.",
        "total_global_vehicles": 0,
        "total_observations": 0,
        "total_trajectories": 0,
        "multi_camera_vehicles": 0,
        "vehicle_class_statistics": {},
        "camera_statistics": {},
        "heatmap_statistics": [],
        "od_statistics": {"cameras": [], "matrix": {}, "origin_counts": {}, "destination_counts": {}, "total_trips": 0},
        "route_statistics": {"route_densities": [], "total_transitions": 0},
    }


@router.post("/ingest", status_code=status.HTTP_200_OK)
def ingest_analytics_summary(payload: Dict[str, Any]):
    """Ingest new traffic analytics summary checkpoint from AI Engine."""
    global _analytics_cache
    _analytics_cache = payload
    logger.info("Updated live analytics memory cache from AI engine ingestion.")
    return {"success": True, "message": "Analytics summary ingested successfully"}


@router.get("/heatmap")
def get_traffic_heatmap(db: Session = Depends(get_db)):
    """Retrieve normalized spatial traffic observation heatmap points."""
    summary = get_analytics_summary(db)
    return {
        "heatmap_points": summary.get("heatmap_statistics", [])
    }


@router.get("/od-matrix")
def get_od_matrix(db: Session = Depends(get_db)):
    """Retrieve Origin-Destination flow matrix."""
    summary = get_analytics_summary(db)
    return summary.get("od_statistics", {})


@router.get("/routes")
def get_route_densities(db: Session = Depends(get_db)):
    """Retrieve corridor densities between camera nodes."""
    summary = get_analytics_summary(db)
    return summary.get("route_statistics", {})
