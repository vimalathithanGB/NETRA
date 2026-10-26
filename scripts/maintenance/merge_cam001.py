"""Script to merge duplicate camera CAM-001 into CAM_01 in PostgreSQL."""
import sys
from pathlib import Path

# Add backend directory to path
backend_dir = Path(__file__).resolve().parent.parent.parent / "backend"
sys.path.insert(0, str(backend_dir))

from app.db.session import SessionLocal
from sqlalchemy import text

def merge_cam001():
    db = SessionLocal()
    try:
        # Check if CAM_01 exists in cameras
        cam_01 = db.execute(text("SELECT id FROM cameras WHERE id = 'CAM_01'")).fetchone()
        if not cam_01:
            print("CAM_01 not found, inserting CAM_01 before merging...")
            db.execute(text("""
                INSERT INTO cameras (id, name, latitude, longitude, status, location_name, road_name, speed_limit_kmh, fps)
                VALUES ('CAM_01', 'CAM_01 - Mettupalayam Road North', 11.0168, 76.9558, 'online', 
                        'North Ingress Corridor Sensor Node (Mettupalayam Rd Flyover)', 'METTUPALAYAM_ROAD_NORTH', 40.0, 30)
            """))

        # Update referencing tables
        db.execute(text("UPDATE vehicle_observations SET camera_id = 'CAM_01' WHERE camera_id = 'CAM-001'"))
        db.execute(text("UPDATE trajectory_segments SET from_camera = 'CAM_01' WHERE from_camera = 'CAM-001'"))
        db.execute(text("UPDATE trajectory_segments SET to_camera = 'CAM_01' WHERE to_camera = 'CAM-001'"))
        from app.models.entities import VehicleTrajectory
        trajs = db.query(VehicleTrajectory).all()
        for t in trajs:
            if t.camera_sequence and "CAM-001" in t.camera_sequence:
                t.camera_sequence = ["CAM_01" if c == "CAM-001" else c for c in t.camera_sequence]
        
        db.execute(text("UPDATE license_plates SET last_camera_id = 'CAM_01' WHERE last_camera_id = 'CAM-001'"))
        db.execute(text("UPDATE cross_camera_matches SET camera_a = 'CAM_01' WHERE camera_a = 'CAM-001'"))
        db.execute(text("UPDATE cross_camera_matches SET camera_b = 'CAM_01' WHERE camera_b = 'CAM-001'"))
        db.execute(text("UPDATE camera_transitions SET from_camera = 'CAM_01' WHERE from_camera = 'CAM-001'"))
        db.execute(text("UPDATE camera_transitions SET to_camera = 'CAM_01' WHERE to_camera = 'CAM-001'"))
        
        # Delete duplicate CAM-001
        db.execute(text("DELETE FROM cameras WHERE id = 'CAM-001'"))

        db.commit()
        print("SUCCESS: CAM-001 merged into CAM_01 successfully in PostgreSQL.")
    except Exception as e:
        db.rollback()
        print("ERROR:", e)
        raise
    finally:
        db.close()

if __name__ == "__main__":
    merge_cam001()
