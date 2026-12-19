"""License plate captures and ANPR registry API routes."""
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.traffic_service import get_recent_plate_captures

router = APIRouter(prefix="/plates", tags=["ANPR Plates"])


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


@router.get("/captures")
def list_plate_captures(
    response: Response,
    search: Optional[str] = None,
    camera_id: Optional[str] = None,
    vehicle_class: Optional[str] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    include_meta: bool = False,
    db: Session = Depends(get_db),
):
    """Retrieve optical number plate recognition captures with SQL filtering and pagination total."""
    dt_from = _parse_iso(date_from, end_of_day=False)
    dt_to = _parse_iso(date_to, end_of_day=True)
    items, total = get_recent_plate_captures(
        db=db,
        limit=limit,
        skip=skip,
        search=search,
        camera_id=camera_id,
        vehicle_class=vehicle_class,
        status_filter=status_filter,
        date_from=dt_from,
        date_to=dt_to,
    )
    response.headers["X-Total-Count"] = str(total)
    if include_meta:
        return {"items": items, "total": total, "skip": skip, "limit": limit}
    return items
