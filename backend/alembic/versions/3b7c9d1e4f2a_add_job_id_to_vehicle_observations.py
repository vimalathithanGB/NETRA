"""add_job_id_to_vehicle_observations

Revision ID: 3b7c9d1e4f2a
Revises: 2a4b6c8d1e3f
Create Date: 2026-12-19 12:50:00.000000

Prepared migration (NOT applied to existing application DB in Phase 06).
Adds nullable job_id to vehicle_observations (preserving legacy NULL rows)
and creates partial unique index uq_obs_job_camera_track(job_id, camera_id, track_id)
WHERE job_id IS NOT NULL for durable, concurrency-safe job-scoped idempotency.
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "3b7c9d1e4f2a"
down_revision: Union[str, Sequence[str], None] = "2a4b6c8d1e3f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("vehicle_observations", sa.Column("job_id", sa.String(length=64), nullable=True))
    op.create_index("ix_vehicle_observations_job_id", "vehicle_observations", ["job_id"], unique=False)
    op.create_index(
        "uq_obs_job_camera_track",
        "vehicle_observations",
        ["job_id", "camera_id", "track_id"],
        unique=True,
        postgresql_where=sa.text("job_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_obs_job_camera_track", table_name="vehicle_observations")
    op.drop_index("ix_vehicle_observations_job_id", table_name="vehicle_observations")
    op.drop_column("vehicle_observations", "job_id")
