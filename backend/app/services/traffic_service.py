"""Traffic status, ANPR captures, and alert events service."""
import uuid
from datetime import datetime
from typing import List, Optional, Tuple
from fastapi import HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import func, select
from app.models.entities import LicensePlate, VehicleObservation, Camera, Alert, TrafficEvent
from app.schemas.frontend import (
    TrafficZone,
    TrafficIncident,
    TrafficIncidentCreate,
    TrafficEventsResponse,
    PlateCaptureResponse,
    AlertResponse,
    AlertCreate,
)

# Standard Delhi-NCR Smart Grid Traffic Zones
DEFAULT_TRAFFIC_ZONES = [
    TrafficZone(
        id="north-zone",
        name="North Zone",
        status="normal",
        statusText="Normal Flow (18 km/h avg)",
        color="#138808",
        center=(28.6448, 77.2167),
        radiusMeters=1400,
        density="Low",
        avgSpeed="42 km/h",
    ),
    TrafficZone(
        id="central-hub",
        name="Central Hub",
        status="congestion",
        statusText="Congestion Warning (8 km/h)",
        color="#f59e0b",
        center=(28.6139, 77.2090),
        radiusMeters=1600,
        density="High",
        avgSpeed="12 km/h",
    ),
    TrafficZone(
        id="east-corridor",
        name="East Corridor",
        status="normal",
        statusText="Smooth (45 km/h avg)",
        color="#138808",
        center=(28.6280, 77.2789),
        radiusMeters=1800,
        density="Low",
        avgSpeed="48 km/h",
    ),
    TrafficZone(
        id="port-access",
        name="Port Access & Logistics",
        status="incident",
        statusText="Incident Reported (Lane 2 Blocked)",
        color="#ba1a1a",
        center=(28.5355, 77.2410),
        radiusMeters=1300,
        density="Restricted",
        avgSpeed="6 km/h",
    ),
]

# Baseline Incident Overlay Markers
DEFAULT_INCIDENTS = [
    TrafficIncident(
        id="INC-7802",
        title="Lane 2 Bottleneck & Breakdown",
        severity="high",
        latitude=28.5355,
        longitude=77.2410,
        timestamp="14:05 IST",
        corridor="Port Access Arterial",
        description="Commercial carrier disabled on outbound corridor. Patrol dispatched.",
    ),
    TrafficIncident(
        id="INC-7805",
        title="High Density Crawl at Flyover Entry",
        severity="medium",
        latitude=28.5672,
        longitude=77.2100,
        timestamp="14:28 IST",
        corridor="Ring Road & Aurobindo Marg",
        description="Vehicle density spike above 85% threshold.",
    ),
]

DEFAULT_ALERTS = [
    AlertResponse(
        id="ALT-901",
        type="Overspeeding (>110 km/h)",
        plate="DL 04 C 8891",
        location="DND Flyway Entry North",
        severity="Critical",
        time="14:23 IST",
        status="Pending Review",
    ),
    AlertResponse(
        id="ALT-902",
        type="Wrong Way Arterial Ingress",
        plate="UP 16 F 3301",
        location="Ring Road AIIMS Underpass",
        severity="Critical",
        time="14:20 IST",
        status="Pending Review",
    ),
    AlertResponse(
        id="ALT-903",
        type="Stalled Heavy Freight - Lane Block",
        plate="HR 26 DK 5092",
        location="Port Access Arterial",
        severity="High",
        time="14:18 IST",
        status="Under Investigation",
    ),
    AlertResponse(
        id="ALT-904",
        type="Non-Standard Obscured Number Plate",
        plate="BR 01 AB 1234",
        location="Vikas Marg ITO Junction",
        severity="Medium",
        time="14:12 IST",
        status="Pending Review",
    ),
    AlertResponse(
        id="ALT-905",
        type="Red Light Jump Violation",
        plate="KA 01 M 9912",
        location="Connaught Place Outer Circle",
        severity="Medium",
        time="14:02 IST",
        status="e-Challan Queued",
    ),
]


def seed_default_alerts(db: Session) -> int:
    """Seed baseline enforcement alerts into PostgreSQL if not present."""
    count = 0
    for a in DEFAULT_ALERTS:
        if not db.get(Alert, a.id):
            record = Alert(
                id=a.id,
                alert_type=a.type,
                severity=a.severity,
                plate_text=a.plate,
                location_text=a.location,
                timestamp_text=a.time,
                status=a.status,
            )
            db.add(record)
            count += 1
    if count > 0:
        db.commit()
    return count


def seed_default_traffic_events(db: Session) -> int:
    """Seed baseline incident overlay events into PostgreSQL if not present."""
    count = 0
    for inc in DEFAULT_INCIDENTS:
        if not db.get(TrafficEvent, inc.id):
            wkt_geom = f"SRID=4326;POINT({inc.longitude} {inc.latitude})"
            event = TrafficEvent(
                id=inc.id,
                event_type="incident",
                title=inc.title,
                severity=inc.severity,
                corridor=inc.corridor,
                latitude=inc.latitude,
                longitude=inc.longitude,
                location_geom=wkt_geom,
                description=inc.description,
                timestamp_text=inc.timestamp,
                status="active",
            )
            db.add(event)
            count += 1
    if count > 0:
        db.commit()
    return count


def get_traffic_events(db: Optional[Session] = None) -> TrafficEventsResponse:
    """Return persisted traffic incident telemetry from PostgreSQL. Never auto-seeds or fakes on error."""
    if db is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database session unavailable while loading traffic events.",
        )

    try:
        events = db.execute(select(TrafficEvent).order_by(TrafficEvent.id)).scalars().all()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading traffic events.",
        ) from exc

    incidents = [
        TrafficIncident(
            id=e.id,
            title=e.title,
            severity=e.severity,
            latitude=e.latitude if e.latitude is not None else 0.0,
            longitude=e.longitude if e.longitude is not None else 0.0,
            timestamp=e.timestamp_text or (e.created_at.strftime("%H:%M IST") if e.created_at else "Not available"),
            corridor=e.corridor or "Not specified",
            description=e.description or "",
        )
        for e in events
    ]
    return TrafficEventsResponse(
        zones=[],
        incidents=incidents,
    )


def get_recent_plate_captures(
    db: Session,
    limit: int = 100,
    skip: int = 0,
    search: Optional[str] = None,
    camera_id: Optional[str] = None,
    vehicle_class: Optional[str] = None,
    status_filter: Optional[str] = None,
    date_from: Optional[datetime] = None,
    date_to: Optional[datetime] = None,
) -> Tuple[List[PlateCaptureResponse], int]:
    """Return recent ANPR OCR captures from the database with SQL filtering and explicit confidence provenance."""
    try:
        has_obs_plates = (
            db.execute(
                select(func.count(VehicleObservation.id)).where(
                    VehicleObservation.plate_text.isnot(None)
                )
            ).scalar()
            or 0
        ) > 0
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading plate captures.",
        ) from exc

    if has_obs_plates:
        obs_stmt = select(VehicleObservation).where(VehicleObservation.plate_text.isnot(None))
        count_stmt = select(func.count(VehicleObservation.id)).where(VehicleObservation.plate_text.isnot(None))

        if search and search.strip():
            norm = search.strip().upper().replace(" ", "").replace("-", "")
            norm_expr = func.upper(
                func.replace(func.replace(func.coalesce(VehicleObservation.plate_text, ""), " ", ""), "-", "")
            )
            cond = norm_expr.contains(norm)
            obs_stmt = obs_stmt.where(cond)
            count_stmt = count_stmt.where(cond)

        if camera_id and camera_id.strip():
            cam = camera_id.strip()
            obs_stmt = obs_stmt.where(VehicleObservation.camera_id == cam)
            count_stmt = count_stmt.where(VehicleObservation.camera_id == cam)

        if vehicle_class and vehicle_class.strip():
            vclass = vehicle_class.strip().lower()
            cond = func.lower(func.coalesce(VehicleObservation.vehicle_class, "")) == vclass
            obs_stmt = obs_stmt.where(cond)
            count_stmt = count_stmt.where(cond)

        if status_filter and status_filter.strip():
            st = status_filter.strip().lower()
            if st in ("tentative", "stable"):
                cond = VehicleObservation.plate_status == "stable"
            else:
                cond = func.coalesce(VehicleObservation.plate_status, "") != "stable"
            obs_stmt = obs_stmt.where(cond)
            count_stmt = count_stmt.where(cond)

        if date_from is not None:
            obs_stmt = obs_stmt.where(VehicleObservation.created_at >= date_from)
            count_stmt = count_stmt.where(VehicleObservation.created_at >= date_from)

        if date_to is not None:
            obs_stmt = obs_stmt.where(VehicleObservation.created_at <= date_to)
            count_stmt = count_stmt.where(VehicleObservation.created_at <= date_to)

        total = int(db.execute(count_stmt).scalar() or 0)
        obs_list = (
            db.execute(
                obs_stmt.order_by(VehicleObservation.id.desc()).offset(skip).limit(limit)
            )
            .scalars()
            .all()
        )
        results: List[PlateCaptureResponse] = []
        for o in obs_list:
            raw_conf = o.best_ocr_confidence if o.best_ocr_confidence is not None else o.plate_confidence
            results.append(
                PlateCaptureResponse(
                    id=o.id,
                    plate=o.plate_text or "UNKNOWN",
                    type=o.vehicle_class,
                    camId=o.camera_id,
                    timestamp=o.created_at.strftime("%H:%M:%S") if o.created_at else None,
                    confidence=str(raw_conf) if raw_conf is not None else None,
                    ocr_confidence=None,
                    raw_confidence=raw_conf,
                    confidence_scale="unverified" if raw_conf is not None else "unavailable",
                    status="Tentative" if o.plate_status == "stable" else "Review",
                )
            )
        return results, total

    plate_stmt = select(LicensePlate)
    plate_count_stmt = select(func.count(LicensePlate.id))
    if search and search.strip():
        norm = search.strip().upper().replace(" ", "").replace("-", "")
        norm_expr = func.upper(
            func.replace(func.replace(func.coalesce(LicensePlate.plate_text, ""), " ", ""), "-", "")
        )
        cond = norm_expr.contains(norm)
        plate_stmt = plate_stmt.where(cond)
        plate_count_stmt = plate_count_stmt.where(cond)

    if camera_id and camera_id.strip():
        cam = camera_id.strip()
        plate_stmt = plate_stmt.where(LicensePlate.last_camera_id == cam)
        plate_count_stmt = plate_count_stmt.where(LicensePlate.last_camera_id == cam)

    if vehicle_class and vehicle_class.strip():
        vclass = vehicle_class.strip().lower()
        cond = func.lower(func.coalesce(LicensePlate.vehicle_class, "")) == vclass
        plate_stmt = plate_stmt.where(cond)
        plate_count_stmt = plate_count_stmt.where(cond)

    if status_filter and status_filter.strip():
        st = status_filter.strip().lower()
        if st in ("tentative", "stable"):
            cond = LicensePlate.plate_status == "stable"
        else:
            cond = func.coalesce(LicensePlate.plate_status, "") != "stable"
        plate_stmt = plate_stmt.where(cond)
        plate_count_stmt = plate_count_stmt.where(cond)

    if date_from is not None:
        plate_stmt = plate_stmt.where(LicensePlate.last_seen_timestamp >= date_from)
        plate_count_stmt = plate_count_stmt.where(LicensePlate.last_seen_timestamp >= date_from)

    if date_to is not None:
        plate_stmt = plate_stmt.where(LicensePlate.last_seen_timestamp <= date_to)
        plate_count_stmt = plate_count_stmt.where(LicensePlate.last_seen_timestamp <= date_to)

    total = int(db.execute(plate_count_stmt).scalar() or 0)
    plates = (
        db.execute(plate_stmt.order_by(LicensePlate.id.desc()).offset(skip).limit(limit))
        .scalars()
        .all()
    )
    return (
        [
            PlateCaptureResponse(
                id=p.id,
                plate=p.plate_text,
                type=p.vehicle_class or "Vehicle",
                camId=p.last_camera_id or "Unknown",
                timestamp=p.last_seen_timestamp.strftime("%H:%M:%S") if p.last_seen_timestamp else None,
                confidence=str(p.confidence) if p.confidence is not None else None,
                ocr_confidence=None,
                raw_confidence=p.confidence,
                confidence_scale="unverified" if p.confidence is not None else "unavailable",
                status="Tentative" if p.plate_status == "stable" else "Review",
            )
            for p in plates
        ],
        total,
    )


def get_active_alerts(db: Session) -> List[AlertResponse]:
    """Return active traffic violations and critical enforcement alerts from PostgreSQL."""
    try:
        alerts = db.execute(select(Alert).order_by(Alert.id)).scalars().all()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable while loading alerts.",
        ) from exc

    return [
        AlertResponse(
            id=a.id,
            type=a.alert_type,
            plate=a.plate_text or "UNKNOWN",
            location=a.location_text or "Not specified",
            severity=a.severity,
            time=a.timestamp_text or (a.created_at.strftime("%H:%M IST") if a.created_at else "Not available"),
            status=a.status,
        )
        for a in alerts
    ]


def create_alert(db: Session, alert_in: AlertCreate) -> AlertResponse:
    """Create a new persistent alert in PostgreSQL."""
    alert_id = (alert_in.id or "").strip() or f"ALT-{uuid.uuid4().hex[:10].upper()}"
    if db.get(Alert, alert_id) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Alert '{alert_id}' already exists.",
        )
    record = Alert(
        id=alert_id,
        alert_type=alert_in.alert_type,
        severity=alert_in.severity or "Medium",
        message=alert_in.message,
        camera_id=alert_in.camera_id,
        global_vehicle_id=alert_in.global_vehicle_id,
        plate_text=alert_in.plate_text,
        location_text=alert_in.location_text,
        timestamp_text=alert_in.timestamp_text,
        status=alert_in.status or "Pending Review",
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return AlertResponse(
        id=record.id,
        type=record.alert_type,
        plate=record.plate_text or "UNKNOWN",
        location=record.location_text or "Corridor Node",
        severity=record.severity,
        time=record.timestamp_text or "Just now",
        status=record.status,
    )


def create_traffic_incident(db: Session, inc_in: TrafficIncidentCreate) -> TrafficIncident:
    """Create a new persistent traffic incident in PostgreSQL."""
    inc_id = (inc_in.id or "").strip() or f"INC-{uuid.uuid4().hex[:10].upper()}"
    if db.get(TrafficEvent, inc_id) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Traffic incident '{inc_id}' already exists.",
        )
    wkt_geom = f"SRID=4326;POINT({inc_in.longitude or 77.2100} {inc_in.latitude or 28.5672})"
    record = TrafficEvent(
        id=inc_id,
        event_type=inc_in.event_type or "incident",
        title=inc_in.title,
        severity=inc_in.severity or "medium",
        camera_id=inc_in.camera_id,
        corridor=inc_in.corridor,
        latitude=inc_in.latitude,
        longitude=inc_in.longitude,
        location_geom=wkt_geom,
        description=inc_in.description,
        timestamp_text=inc_in.timestamp_text or "Now",
        status=inc_in.status or "active",
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return TrafficIncident(
        id=record.id,
        title=record.title,
        severity=record.severity,
        latitude=record.latitude or 28.5672,
        longitude=record.longitude or 77.2100,
        timestamp=record.timestamp_text or "Now",
        corridor=record.corridor or "Corridor",
        description=record.description or "",
    )

