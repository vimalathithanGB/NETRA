"""
NETRA — Live Video Testing API Router
Module: backend/app/api/v1/video_testing.py
=============================================================================
Manages test video uploads, AI Engine processing jobs, and real-time telemetry:
1. POST /jobs            -> Upload video, validate camera, spawn AI worker
2. GET  /jobs/{id}       -> Poll real-time processing status & AI metrics
3. GET  /jobs/{id}/video -> Stream transcoded H.264 annotated video
4. GET  /outputs/{stem}/video -> Stream pre-generated output video safely
=============================================================================
"""

import os
import re
import sys
import json
import uuid
import signal
import shutil
import logging
import subprocess
from pathlib import Path
from datetime import datetime, timezone
from typing import Dict, Any, Optional, Tuple

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    UploadFile,
    File,
    Form,
    BackgroundTasks,
    status,
)
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import select

from app.core.config import settings
from app.db.session import get_db, SessionLocal
from app.models.entities import Camera
from app.schemas.ai_contracts import VehicleTrackInput
from app.services.ingest_service import ingest_tracks

logger = logging.getLogger("NETRA.VideoTestingAPI")

router = APIRouter(prefix="/video-testing", tags=["Live Video Testing"])

# Resolve Project Root and Output Directories
BACKEND_DIR = Path(__file__).resolve().parent.parent.parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
UPLOADS_DIR = PROJECT_ROOT / "data" / "test_uploads"
RUNS_DIR = PROJECT_ROOT / "runs" / "video_testing"
OUTPUTS_DIR = PROJECT_ROOT / "data" / "outputs"

UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
RUNS_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv"}
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def _max_file_size_bytes() -> int:
    return int(settings.VIDEO_MAX_FILE_SIZE_MB) * 1024 * 1024


def _safe_child_dir(base_dir: Path, identifier: str, label: str = "identifier") -> Path:
    """Validate identifier and ensure resolved child stays strictly inside base_dir."""
    if not identifier or ".." in identifier or not _SAFE_ID_RE.match(identifier):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {label}.",
        )
    base_resolved = base_dir.resolve()
    candidate = (base_resolved / identifier).resolve()
    if candidate == base_resolved or not candidate.is_relative_to(base_resolved):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {label} path.",
        )
    return candidate


def _resolve_python_executable() -> Path:
    """Resolve the AI Engine Python executable (preferring root venv with PyTorch & CUDA)."""
    root_venv_python = PROJECT_ROOT / "venv" / "Scripts" / "python.exe"
    if root_venv_python.exists():
        return root_venv_python
    backend_venv_python = BACKEND_DIR / ".venv" / "Scripts" / "python.exe"
    if backend_venv_python.exists():
        return backend_venv_python
    return Path(sys.executable)


def _terminate_process_tree(proc: subprocess.Popen) -> None:
    """Terminate worker process and any spawned child processes (e.g. FFmpeg)."""
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                capture_output=True,
                text=True,
                timeout=15,
            )
        else:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except Exception:
                proc.kill()
    except Exception as kill_err:
        logger.warning(f"Failed process-tree termination for PID {proc.pid}: {kill_err}")
        try:
            proc.kill()
        except Exception:
            pass
    try:
        proc.communicate(timeout=5)
    except Exception:
        pass


def _write_json_atomic(path: Path, data: Dict[str, Any]) -> None:
    temp_file = path.with_suffix(".tmp")
    with open(temp_file, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    shutil.move(str(temp_file), str(path))


def _write_state(
    state_file: Path,
    status: str,
    stage: str,
    stage_label: str,
    progress: int,
    error: Optional[str] = None,
    extra: Optional[Dict[str, Any]] = None,
    metrics_patch: Optional[Dict[str, Any]] = None,
) -> None:
    """Helper to update job state file atomically, preserving existing job metadata."""
    existing: Dict[str, Any] = {}
    if state_file.exists():
        try:
            with open(state_file, "r", encoding="utf-8") as f:
                existing = json.load(f)
        except Exception:
            existing = {}

    existing.update({
        "status": status,
        "stage": stage,
        "stage_label": stage_label,
        "progress_percent": progress,
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "error": error,
    })
    if metrics_patch:
        metrics = dict(existing.get("metrics") or {})
        metrics.update(metrics_patch)
        existing["metrics"] = metrics
    if extra:
        existing.update(extra)

    try:
        _write_json_atomic(state_file, existing)
    except Exception as e:
        logger.warning(f"Failed to write state file {state_file}: {e}")


def _resolve_output_video(job_dir: Path) -> Optional[Path]:
    web_video = job_dir / "annotated_video.mp4"
    raw_video = job_dir / "raw_annotated.mp4"
    if web_video.exists() and web_video.stat().st_size > 0:
        return web_video
    if raw_video.exists() and raw_video.stat().st_size > 0:
        return raw_video
    return None


def _ingest_job_tracks(job_id: str, camera_id: str, job_dir: Path) -> Tuple[str, int, Optional[str]]:
    """
    Single-owner, DB-idempotent ingestion for a completed AI video job.
    DB correctness is enforced via uq_obs_job_camera_track(job_id, camera_id, track_id);
    ingest_receipt.json is written only as informational metadata after DB commit.
    """
    receipt_file = job_dir / "ingest_receipt.json"
    telemetry_file = job_dir / "unified_vehicle_tracks.json"
    if not telemetry_file.exists():
        return "FAILED", 0, "Telemetry file unified_vehicle_tracks.json was not generated."

    try:
        with open(telemetry_file, "r", encoding="utf-8") as tf:
            telemetry = json.load(tf)
    except Exception as read_err:
        return "FAILED", 0, f"Failed to read telemetry output: {read_err}"

    raw_tracks = telemetry.get("vehicle_tracks", [])
    validated_tracks = []
    for t in raw_tracks:
        try:
            validated_tracks.append(VehicleTrackInput.model_validate(t))
        except Exception as ve:
            logger.debug(f"Job {job_id}: Skipping track validation: {ve}")

    if not validated_tracks:
        _write_json_atomic(
            receipt_file,
            {
                "job_id": job_id,
                "camera_id": camera_id,
                "completed": True,
                "ingested_count": 0,
                "completed_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        return "SKIPPED_EMPTY", 0, None

    try:
        with SessionLocal() as db:
            count = ingest_tracks(
                db,
                camera_id=camera_id,
                tracks=validated_tracks,
                commit=True,
                job_id=job_id,
            )
        _write_json_atomic(
            receipt_file,
            {
                "job_id": job_id,
                "camera_id": camera_id,
                "completed": True,
                "ingested_count": count,
                "completed_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        logger.info(f"Job {job_id}: Successfully ingested {count} observations into DB for {camera_id}.")
        return "SUCCEEDED", count, None
    except Exception as db_err:
        logger.error(f"Job {job_id}: Database ingestion failed: {db_err}", exc_info=True)
        return "FAILED", 0, str(db_err)


def _process_video_background_task(job_id: str, camera_id: str, input_video_path: Path, job_dir: Path) -> None:
    """Background execution worker: invokes AI pipeline script and owns DB ingestion."""
    logger.info(f"Starting background AI execution for job {job_id} on camera {camera_id}...")
    state_file = job_dir / "job_state.json"
    python_exe = _resolve_python_executable()
    runner_script = PROJECT_ROOT / "scripts" / "run_video_testing_pipeline.py"
    timeout_seconds = int(settings.VIDEO_PROCESSING_TIMEOUT_SECONDS)

    cmd = [
        str(python_exe),
        str(runner_script),
        "--job-id", job_id,
        "--camera-id", camera_id,
        "--video-path", str(input_video_path),
        "--output-dir", str(job_dir),
    ]

    popen_kwargs: Dict[str, Any] = {
        "cwd": str(PROJECT_ROOT),
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        popen_kwargs["start_new_session"] = True

    proc: Optional[subprocess.Popen] = None
    try:
        proc = subprocess.Popen(cmd, **popen_kwargs)
        stdout, stderr = proc.communicate(timeout=timeout_seconds)

        if proc.returncode != 0:
            logger.error(f"AI runner failed with exit code {proc.returncode}:\n{stderr}\n{stdout}")
            _write_state(
                state_file,
                status="FAILED",
                stage="FAILED",
                stage_label="AI Engine execution failed. Check backend logs.",
                progress=100,
                error=stderr or stdout or "Subprocess returned non-zero code.",
                extra={
                    "processing_status": "FAILED",
                    "output_status": "FAILED",
                    "ingestion_status": "NOT_RUN",
                },
            )
            return

        # Verify output video & perform single-owner idempotent DB ingestion
        output_video = _resolve_output_video(job_dir)
        output_status = "GENERATED" if output_video is not None else "MISSING"
        video_url = f"/api/v1/video-testing/jobs/{job_id}/video" if output_video is not None else None

        ingest_status, ingest_count, ingest_error = _ingest_job_tracks(job_id, camera_id, job_dir)

        warnings = []
        if output_status == "MISSING":
            warnings.append("Annotated output video was not generated.")
        if ingest_status == "FAILED":
            warnings.append(f"Database ingestion failed: {ingest_error}")

        warning_text = " ".join(warnings) if warnings else None
        if warnings:
            final_status = "PARTIAL_SUCCESS"
            final_stage = "PARTIAL_SUCCESS"
            final_label = "AI processing finished with warnings; review output and ingestion status."
        else:
            final_status = "COMPLETED"
            final_stage = "COMPLETED"
            final_label = "AI video processing and database ingestion complete."

        _write_state(
            state_file,
            status=final_status,
            stage=final_stage,
            stage_label=final_label,
            progress=100,
            error=None,
            metrics_patch={
                "db_ingested_observations": ingest_count,
                "db_ingest_error": ingest_error,
            },
            extra={
                "processing_status": "COMPLETED",
                "output_status": output_status,
                "ingestion_status": ingest_status,
                "ingestion_error": ingest_error,
                "warning": warning_text,
                "video_relative_url": video_url,
            },
        )

    except subprocess.TimeoutExpired:
        logger.error(f"Job {job_id} timed out after {timeout_seconds} seconds; terminating worker tree.")
        if proc is not None:
            _terminate_process_tree(proc)
        _write_state(
            state_file,
            status="FAILED",
            stage="FAILED",
            stage_label=f"AI processing timed out after {timeout_seconds} seconds.",
            progress=100,
            error=f"Processing timeout exceeded ({timeout_seconds}s).",
            extra={
                "processing_status": "FAILED",
                "output_status": "FAILED",
                "ingestion_status": "NOT_RUN",
            },
        )
    except Exception as e:
        logger.error(f"Unexpected error in background worker for {job_id}: {e}", exc_info=True)
        if proc is not None and proc.poll() is None:
            _terminate_process_tree(proc)
        _write_state(
            state_file,
            status="FAILED",
            stage="FAILED",
            stage_label="Unexpected execution failure.",
            progress=100,
            error=str(e),
            extra={
                "processing_status": "FAILED",
                "output_status": "FAILED",
                "ingestion_status": "NOT_RUN",
            },
        )


@router.post("/jobs", status_code=status.HTTP_201_CREATED)
async def create_video_testing_job(
    background_tasks: BackgroundTasks,
    camera_id: str = Form(..., description="Camera ID e.g. CAM_01"),
    file: UploadFile = File(..., description="Test traffic video (MP4, AVI, MOV, MKV)"),
    db: Session = Depends(get_db),
):
    """
    Upload a traffic video file, validate camera association, and trigger the real NETRA AI Engine pipeline.
    """
    clean_cam_id = camera_id.strip()
    if not clean_cam_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Camera ID is required.",
        )

    # 1. Validate Camera Existence in DB
    camera = db.get(Camera, clean_cam_id)
    if not camera:
        stmt = select(Camera).where(Camera.id.ilike(clean_cam_id))
        camera = db.execute(stmt).scalars().first()

    if not camera:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Camera '{clean_cam_id}' not found in database. Please select a registered camera node.",
        )

    # 2. Validate File Name & Extension
    raw_filename = Path(file.filename or "").name
    if not raw_filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded video filename is missing.",
        )
    file_ext = Path(raw_filename).suffix.lower()
    if file_ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported video format '{file_ext}'. Allowed formats: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    # 3. Create Unique Job Directories (guaranteed inside UPLOADS_DIR / RUNS_DIR)
    job_id = f"VT-{uuid.uuid4().hex[:10].upper()}"
    job_upload_dir = _safe_child_dir(UPLOADS_DIR, job_id, "job ID")
    job_run_dir = _safe_child_dir(RUNS_DIR, job_id, "job ID")

    job_upload_dir.mkdir(parents=True, exist_ok=True)
    job_run_dir.mkdir(parents=True, exist_ok=True)

    input_path = (job_upload_dir / f"input{file_ext}").resolve()
    if not input_path.is_relative_to(job_upload_dir.resolve()):
        shutil.rmtree(job_upload_dir, ignore_errors=True)
        shutil.rmtree(job_run_dir, ignore_errors=True)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid upload path.")

    max_bytes = _max_file_size_bytes()

    # 4. Stream Upload to Disk and Enforce Size Bounds
    file_size = 0
    try:
        with open(input_path, "wb") as buffer:
            while chunk := await file.read(1024 * 1024):  # 1MB chunks
                file_size += len(chunk)
                if file_size > max_bytes:
                    buffer.close()
                    shutil.rmtree(job_upload_dir, ignore_errors=True)
                    shutil.rmtree(job_run_dir, ignore_errors=True)
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File exceeds maximum allowed size of {settings.VIDEO_MAX_FILE_SIZE_MB} MB.",
                    )
                buffer.write(chunk)

        if file_size == 0:
            shutil.rmtree(job_upload_dir, ignore_errors=True)
            shutil.rmtree(job_run_dir, ignore_errors=True)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded video file is empty.",
            )
    except HTTPException:
        raise
    except Exception as e:
        shutil.rmtree(job_upload_dir, ignore_errors=True)
        shutil.rmtree(job_run_dir, ignore_errors=True)
        logger.error(f"Failed to save uploaded file: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to receive video stream.",
        )

    # 5. Initialize Job State
    state_file = job_run_dir / "job_state.json"
    initial_state = {
        "job_id": job_id,
        "camera_id": camera.id,
        "camera_name": camera.name,
        "road_name": camera.road_name,
        "location_name": camera.location_name,
        "filename": raw_filename,
        "file_size_bytes": file_size,
        "status": "QUEUED",
        "stage": "QUEUED",
        "stage_label": "Video received. Allocating AI execution worker...",
        "progress_percent": 5,
        "processing_status": "PENDING",
        "output_status": "PENDING",
        "ingestion_status": "PENDING",
        "ingestion_error": None,
        "warning": None,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "error": None,
        "metrics": {},
        "video_relative_url": None,
    }
    _write_json_atomic(state_file, initial_state)

    # 6. Dispatch Background AI Worker
    background_tasks.add_task(
        _process_video_background_task,
        job_id=job_id,
        camera_id=camera.id,
        input_video_path=input_path,
        job_dir=job_run_dir,
    )

    logger.info(f"Created video testing job {job_id} for camera {camera.id} ({raw_filename}, {file_size / 1024 / 1024:.2f} MB)")
    return {
        "job_id": job_id,
        "camera_id": camera.id,
        "camera_name": camera.name,
        "status": "QUEUED",
        "filename": raw_filename,
        "message": "AI processing job created and queued successfully.",
    }


@router.get("/jobs")
def list_video_testing_jobs():
    """List all processed video testing jobs and outputs."""
    jobs = []
    if RUNS_DIR.exists():
        for job_folder in sorted(RUNS_DIR.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
            if not job_folder.is_dir():
                continue
            state_file = job_folder / "job_state.json"
            if state_file.exists():
                try:
                    with open(state_file, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    jobs.append(data)
                except Exception:
                    pass
    return jobs


@router.get("/outputs/{video_stem}/video")
def get_output_video_stream(video_stem: str):
    """Stream video directly from data/outputs/<video_stem>/annotated_video.mp4."""
    outputs_dir = _safe_child_dir(OUTPUTS_DIR, video_stem, "video identifier")
    target_video = _resolve_output_video(outputs_dir)
    if target_video is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Output video '{video_stem}' not found.",
        )

    return FileResponse(
        path=str(target_video),
        media_type="video/mp4",
        filename=f"{video_stem}_annotated.mp4",
    )


@router.get("/jobs/{job_id}")
def get_video_testing_job_status(job_id: str):
    """Poll the current processing state, stage, progress, and AI metrics for a given job."""
    job_run_dir = _safe_child_dir(RUNS_DIR, job_id, "job ID")
    state_file = job_run_dir / "job_state.json"

    if not state_file.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job '{job_id}' not found.",
        )

    try:
        with open(state_file, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        logger.error(f"Error reading job state for {job_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error reading job state.",
        )


@router.get("/jobs/{job_id}/video")
def get_processed_video(job_id: str):
    """Stream the annotated AI output video with detection and tracking overlays."""
    job_run_dir = _safe_child_dir(RUNS_DIR, job_id, "job ID")
    target_video = _resolve_output_video(job_run_dir)
    if target_video is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Processed video is not ready yet or was not generated.",
        )

    return FileResponse(
        path=str(target_video),
        media_type="video/mp4",
        filename=f"{job_id}_annotated.mp4",
    )
