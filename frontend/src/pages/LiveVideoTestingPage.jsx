import React, { useState, useEffect, useRef } from 'react';
import { getCameras } from '../services/gisService';

const STAGES = [
  { id: 'VIDEO_LOADING', label: '1. Video Loaded', icon: 'file_open' },
  { id: 'MODEL_INITIALIZATION', label: '2. Camera & Pipeline Bound', icon: 'memory' },
  { id: 'AI_PERCEPTION', label: '3. Vehicle & Plate Detection', icon: 'radar' },
  { id: 'BYTETRACK_TRACKING', label: '4. ByteTrack Motion Tracking', icon: 'timeline' },
  { id: 'PADDLE_OCR', label: '5. PaddleOCR License Plates', icon: 'document_scanner' },
  { id: 'REID_EMBEDDING', label: '6. OSNet-AIN Vehicle Re-ID', icon: 'fingerprint' },
  { id: 'DATABASE_INGESTION', label: '7. Database Ingestion (PostGIS)', icon: 'database' }
];

export default function LiveVideoTestingPage({ setRoute }) {
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileValidationErr, setFileValidationErr] = useState(null);
  const [useSampleVideo, setUseSampleVideo] = useState(false);

  // Job execution states: IDLE | UPLOADING | QUEUED | PROCESSING | COMPLETED | FAILED
  const [jobState, setJobState] = useState({
    status: 'IDLE',
    stage: 'IDLE',
    stage_label: '',
    progress_percent: 0,
    job_id: null,
    metrics: null,
    video_url: null,
    error: null,
  });

  const [uploadProgress, setUploadProgress] = useState(0);
  const pollIntervalRef = useRef(null);
  const fileInputRef = useRef(null);

  const [processedJobs, setProcessedJobs] = useState([]);
  const [activeJobId, setActiveJobId] = useState('JOB-CAM01-155508');

  // Load available processed jobs from backend and auto-load video_20261013_155508
  useEffect(() => {
    fetch('/api/v1/video-testing/jobs')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          const completed = data.filter((j) => j.status === 'COMPLETED' && j.video_relative_url);
          setProcessedJobs(completed);

          // Find video_20261013_155508 or JOB-CAM01-155508
          const target = completed.find(
            (j) => j.job_id === 'JOB-CAM01-155508' || j.video_name?.includes('155508')
          ) || completed[0];

          if (target) {
            setActiveJobId(target.job_id);
            setJobState({
              status: target.status,
              stage: target.stage || 'COMPLETED',
              stage_label: target.stage_label || 'AI video processing and database ingestion complete.',
              progress_percent: 100,
              job_id: target.job_id,
              metrics: target.metrics,
              video_url: target.video_relative_url,
              error: null,
            });
            if (target.camera_id) setSelectedCameraId(target.camera_id);
          }
        }
      })
      .catch((err) => {
        console.warn('Failed to load processed jobs list:', err);
      });
  }, []);

  const handleSelectProcessedJob = (job) => {
    setActiveJobId(job.job_id);
    setJobState({
      status: job.status,
      stage: job.stage || 'COMPLETED',
      stage_label: job.stage_label || 'AI video processing and database ingestion complete.',
      progress_percent: 100,
      job_id: job.job_id,
      metrics: job.metrics,
      video_url: job.video_relative_url,
      error: null,
    });
    if (job.camera_id) setSelectedCameraId(job.camera_id);
  };

  // Load real cameras from FastAPI backend
  useEffect(() => {
    getCameras()
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setCameras(data);
          setSelectedCameraId(data[0].id);
        }
      })
      .catch((err) => {
        console.warn('Failed to load cameras for testing:', err);
      });
  }, []);

  // Poll job status while active
  useEffect(() => {
    if (jobState.status === 'QUEUED' || jobState.status === 'PROCESSING') {
      pollIntervalRef.current = setInterval(async () => {
        if (!jobState.job_id) return;
        try {
          const res = await fetch(`/api/v1/video-testing/jobs/${jobState.job_id}`);
          if (res.ok) {
            const data = await res.json();
            setJobState((prev) => ({
              ...prev,
              status: data.status,
              stage: data.stage,
              stage_label: data.stage_label || '',
              progress_percent: data.progress_percent || 0,
              metrics: data.metrics || prev.metrics,
              video_url: data.video_relative_url || prev.video_url,
              error: data.error || null,
            }));

            if (data.status === 'COMPLETED' || data.status === 'FAILED') {
              clearInterval(pollIntervalRef.current);
            }
          }
        } catch (e) {
          console.warn('Polling error:', e);
        }
      }, 2000);
    } else {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
      }
    }

    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, [jobState.status, jobState.job_id]);

  const selectedCamera = cameras.find((c) => c.id === selectedCameraId) || null;

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    setFileValidationErr(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const validExtensions = ['.mp4', '.avi', '.mov', '.mkv'];
    const nameLower = file.name.toLowerCase();
    const hasValidExt = validExtensions.some((ext) => nameLower.endsWith(ext));

    if (!hasValidExt) {
      setFileValidationErr(`Unsupported file type. Please upload MP4, AVI, MOV, or MKV.`);
      setSelectedFile(null);
      return;
    }

    const maxSizeMb = 150;
    if (file.size > maxSizeMb * 1024 * 1024) {
      setFileValidationErr(`File exceeds ${maxSizeMb} MB limit (${(file.size / 1024 / 1024).toFixed(1)} MB).`);
      setSelectedFile(null);
      return;
    }

    setUseSampleVideo(false);
    setSelectedFile(file);
  };

  const handleLoadSampleVideo = async () => {
    try {
      setFileValidationErr(null);
      // Fetch sample corridor video from backend
      const sampleBlob = await fetch('/api/v1/video-testing/jobs/test-smoke-001/video')
        .then((r) => r.ok ? r.blob() : null)
        .catch(() => null);

      if (sampleBlob) {
        const file = new File([sampleBlob], 'test_corridor_sample.mp4', { type: 'video/mp4' });
        setSelectedFile(file);
        setUseSampleVideo(true);
      } else {
        setFileValidationErr('Sample corridor test video is not currently available from the server. Please upload an MP4 or AVI file directly.');
        setSelectedFile(null);
        setUseSampleVideo(false);
      }
    } catch (err) {
      console.error('Sample video load error:', err);
      setFileValidationErr('Failed to retrieve sample video from backend. Please upload a video file directly.');
      setSelectedFile(null);
      setUseSampleVideo(false);
    }
  };

  const handleStartProcessing = async () => {
    if (!selectedCameraId) {
      setFileValidationErr('Please select a valid surveillance camera node.');
      return;
    }
    if (!selectedFile) {
      setFileValidationErr('Please select a video file to test.');
      return;
    }

    setJobState({
      status: 'UPLOADING',
      stage: 'UPLOADING',
      stage_label: 'Uploading video payload to NETRA backend...',
      progress_percent: 5,
      job_id: null,
      metrics: null,
      video_url: null,
      error: null,
    });
    setUploadProgress(10);

    const formData = new FormData();
    formData.append('camera_id', selectedCameraId);
    formData.append('file', selectedFile);

    try {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/v1/video-testing/jobs', true);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.round((event.loaded / event.total) * 100);
          setUploadProgress(percent);
        }
      };

      xhr.onload = () => {
        if (xhr.status === 201 || xhr.status === 200) {
          const res = JSON.parse(xhr.responseText);
          setJobState({
            status: 'QUEUED',
            stage: 'QUEUED',
            stage_label: 'Video uploaded. Initializing AI perception pipeline...',
            progress_percent: 15,
            job_id: res.job_id,
            metrics: null,
            video_url: null,
            error: null,
          });
        } else {
          let errDetail = 'Failed to upload video';
          try {
            const errRes = JSON.parse(xhr.responseText);
            errDetail = errRes.detail || errDetail;
          } catch (_) {}
          setJobState({
            status: 'FAILED',
            stage: 'FAILED',
            stage_label: 'Upload rejected by backend.',
            progress_percent: 100,
            job_id: null,
            metrics: null,
            video_url: null,
            error: errDetail,
          });
        }
      };

      xhr.onerror = () => {
        setJobState({
          status: 'FAILED',
          stage: 'FAILED',
          stage_label: 'Network error communicating with backend.',
          progress_percent: 100,
          job_id: null,
          metrics: null,
          video_url: null,
          error: 'Connection to NETRA backend failed. Ensure backend server is running.',
        });
      };

      xhr.send(formData);
    } catch (e) {
      setJobState({
        status: 'FAILED',
        stage: 'FAILED',
        stage_label: 'Failed to initiate upload.',
        progress_percent: 100,
        job_id: null,
        metrics: null,
        video_url: null,
        error: e.message || 'Unknown upload exception',
      });
    }
  };

  const handleReset = () => {
    setJobState({
      status: 'IDLE',
      stage: 'IDLE',
      stage_label: '',
      progress_percent: 0,
      job_id: null,
      metrics: null,
      video_url: null,
      error: null,
    });
    setSelectedFile(null);
    setUseSampleVideo(false);
    setFileValidationErr(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const isBusy = jobState.status === 'UPLOADING' || jobState.status === 'QUEUED' || jobState.status === 'PROCESSING';

  return (
    <div style={{ padding: '1.5rem 2rem', maxWidth: '1600px', margin: '0 auto' }}>
      {/* Page Title Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#00C8FF', letterSpacing: '0.08em' }}>
            Optical Intelligence Verification Unit
          </div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, color: '#EAF2FF', margin: 0 }}>
            Live Video Testing Console
          </h1>
          <p style={{ fontSize: '12.5px', color: '#9DB0C9', margin: '3px 0 0 0' }}>
            Upload raw surveillance feeds, associate with registered nodes, and execute the full NETRA AI Pipeline
          </p>
        </div>

        {/* Status Header Badge */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{
            fontSize: '11.5px',
            fontWeight: 700,
            padding: '6px 14px',
            borderRadius: '8px',
            backgroundColor: isBusy ? 'rgba(234, 179, 8, 0.15)' : jobState.status === 'COMPLETED' ? 'rgba(74, 222, 128, 0.15)' : 'rgba(0, 200, 255, 0.12)',
            color: isBusy ? '#facc15' : jobState.status === 'COMPLETED' ? '#4ade80' : '#00C8FF',
            border: `1px solid ${isBusy ? 'rgba(234, 179, 8, 0.3)' : jobState.status === 'COMPLETED' ? 'rgba(74, 222, 128, 0.3)' : 'rgba(0, 200, 255, 0.3)'}`,
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}>
            <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
              {isBusy ? 'sync' : jobState.status === 'COMPLETED' ? 'check_circle' : 'smart_display'}
            </span>
            <span>{jobState.status}</span>
          </div>

          {jobState.status === 'COMPLETED' && (
            <button
              onClick={handleReset}
              style={{
                backgroundColor: '#0D1B2D',
                border: '1px solid rgba(0, 200, 255, 0.25)',
                padding: '6px 14px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 600,
                color: '#EAF2FF',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                transition: 'all 0.15s ease'
              }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '15px', color: '#00C8FF' }}>refresh</span>
              Test Another Video
            </button>
          )}
        </div>
      </div>

      {/* Processed Multi-Camera Feeds Banner */}
      <div style={{
        backgroundColor: '#0D1B2D',
        borderRadius: '12px',
        border: '1px solid rgba(0, 200, 255, 0.2)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
        padding: '1.25rem 1.5rem',
        marginBottom: '1.5rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '14px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: '40px',
            height: '40px',
            borderRadius: '10px',
            backgroundColor: 'rgba(0, 200, 255, 0.15)',
            border: '1px solid rgba(0, 200, 255, 0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#00C8FF'
          }}>
            <span className="material-symbols-outlined" style={{ fontSize: '22px' }}>video_library</span>
          </div>
          <div>
            <div style={{ fontSize: '13px', fontWeight: 800, color: '#EAF2FF', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Processed Optical Surveillance Feeds
            </div>
            <div style={{ fontSize: '12px', color: '#9DB0C9', marginTop: '2px' }}>
              Select an uploaded &amp; AI-processed video feed to inspect live detections, plate recognition, and Re-ID tracks.
            </div>
          </div>
        </div>

        {/* Action Buttons for the 3 processed videos */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {[
            { id: 'JOB-CAM01-155508', name: 'video_20261013_155508.mp4', cam: 'CAM_01', title: 'Video 1 (CAM_01 • Avinashi Rd)', badge: '45 Tracks • TN34T2858' },
            { id: 'JOB-CAM02-155602', name: 'video_20261013_155602.mp4', cam: 'CAM_02', title: 'Video 2 (CAM_02 • Central)', badge: '48 Tracks • TN34L0981' },
            { id: 'JOB-CAM03-155532', name: 'VID20261013155532.mp4', cam: 'CAM_03', title: 'Video 3 (CAM_03 • Junction)', badge: '221 Tracks • 7 Plates' }
          ].map((item) => {
            const isSelected = activeJobId === item.id || jobState.job_id === item.id || jobState.video_name === item.name;
            return (
              <button
                key={item.id}
                onClick={() => {
                  const job = processedJobs.find((j) => j.job_id === item.id || j.video_name?.includes(item.name.replace('.mp4', '')));
                  if (job) {
                    handleSelectProcessedJob(job);
                  } else {
                    handleSelectProcessedJob({
                      status: 'COMPLETED',
                      stage: 'COMPLETED',
                      stage_label: 'AI video processing and database ingestion complete.',
                      progress_percent: 100,
                      job_id: item.id,
                      camera_id: item.cam,
                      video_name: item.name,
                      video_relative_url: `/api/v1/video-testing/jobs/${item.id}/video`,
                    });
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 15px',
                  borderRadius: '8px',
                  border: isSelected ? '1px solid #00C8FF' : '1px solid rgba(0, 200, 255, 0.15)',
                  backgroundColor: isSelected ? 'rgba(22, 139, 255, 0.18)' : '#071426',
                  color: isSelected ? '#00C8FF' : '#EAF2FF',
                  fontWeight: isSelected ? 800 : 600,
                  fontSize: '12px',
                  cursor: 'pointer',
                  boxShadow: isSelected ? '0 0 14px rgba(0, 200, 255, 0.2)' : 'none',
                  transition: 'all 0.15s ease'
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '18px', color: isSelected ? '#00C8FF' : '#9DB0C9' }}>
                  {isSelected ? 'play_circle' : 'smart_display'}
                </span>
                <div style={{ textAlign: 'left' }}>
                  <div>{item.title}</div>
                  <div style={{ fontSize: '10.5px', color: isSelected ? '#00C8FF' : '#9DB0C9', fontWeight: 500 }}>{item.badge}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Two-Column Layout */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(340px, 420px) 1fr', gap: '1.5rem', alignItems: 'start' }}>

        {/* ========================================================= */}
        {/* LEFT COLUMN: CAMERA SELECTOR + VIDEO UPLOAD CONTROLS      */}
        {/* ========================================================= */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* Card 1: Camera Node Selection */}
          <div style={{
            backgroundColor: '#0D1B2D',
            borderRadius: '12px',
            border: '1px solid rgba(0, 200, 255, 0.2)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
            padding: '1.25rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <span className="material-symbols-outlined" style={{ color: '#00C8FF', fontSize: '20px' }}>videocam</span>
              <h2 style={{ fontSize: '14px', fontWeight: 800, color: '#EAF2FF', margin: 0, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                1. Select Camera Node
              </h2>
            </div>
            <p style={{ fontSize: '11.5px', color: '#9DB0C9', margin: '0 0 12px 0' }}>
              Associate the test video stream with a registered physical or corridor camera.
            </p>

            {cameras.length === 0 ? (
              <div style={{ padding: '12px', backgroundColor: '#071426', borderRadius: '6px', fontSize: '12px', color: '#9DB0C9', textAlign: 'center' }}>
                Loading verified cameras from database...
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <select
                  value={selectedCameraId}
                  onChange={(e) => setSelectedCameraId(e.target.value)}
                  disabled={isBusy}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.25)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    color: '#EAF2FF',
                    backgroundColor: isBusy ? '#071426' : '#071426',
                    outline: 'none',
                    cursor: isBusy ? 'not-allowed' : 'pointer'
                  }}
                >
                  {cameras.map((c) => (
                    <option key={c.id} value={c.id} style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>
                      {c.id} — {c.name || `Camera ${c.id}`} ({c.roadName || c.road_name || 'Highway Corridor'})
                    </option>
                  ))}
                </select>

                {/* Camera Telemetry Metadata Box */}
                {selectedCamera && (
                  <div style={{
                    padding: '12px',
                    borderRadius: '8px',
                    backgroundColor: '#071426',
                    border: '1px solid rgba(0, 200, 255, 0.15)',
                    fontSize: '11.5px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '5px'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#9DB0C9' }}>Camera Node:</span>
                      <span style={{ fontWeight: 700, color: '#00C8FF' }}>{selectedCamera.id}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#9DB0C9' }}>Location:</span>
                      <span style={{ fontWeight: 600, color: '#EAF2FF' }}>{selectedCamera.locationName || selectedCamera.name || 'Coimbatore Grid'}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#9DB0C9' }}>Corridor Road:</span>
                      <span style={{ fontWeight: 600, color: '#EAF2FF' }}>{selectedCamera.roadName || selectedCamera.road_name || 'Avinashi Road'}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#9DB0C9' }}>Status / FPS:</span>
                      <span style={{ fontWeight: 700, color: selectedCamera.status === 'online' ? '#4ade80' : '#facc15' }}>
                        {selectedCamera.status?.toUpperCase() || 'ONLINE'} • {selectedCamera.fps || 30} FPS
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#9DB0C9' }}>Geo Coordinates:</span>
                      <span style={{ fontFamily: 'monospace', fontSize: '11px', color: '#00C8FF' }}>
                        {selectedCamera.latitude?.toFixed(4)}, {selectedCamera.longitude?.toFixed(4)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Card 2: Video File Input */}
          <div style={{
            backgroundColor: '#0D1B2D',
            borderRadius: '12px',
            border: '1px solid rgba(0, 200, 255, 0.2)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
            padding: '1.25rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
              <span className="material-symbols-outlined" style={{ color: '#00C8FF', fontSize: '20px' }}>upload_file</span>
              <h2 style={{ fontSize: '14px', fontWeight: 800, color: '#EAF2FF', margin: 0, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                2. Test Video Input
              </h2>
            </div>
            <p style={{ fontSize: '11.5px', color: '#9DB0C9', margin: '0 0 12px 0' }}>
              Select a traffic video clip (MP4, AVI, MOV). Max size: 150 MB.
            </p>

            {/* Hidden File Input */}
            <input
              type="file"
              ref={fileInputRef}
              accept=".mp4,.avi,.mov,.mkv"
              onChange={handleFileChange}
              disabled={isBusy}
              style={{ display: 'none' }}
            />

            {/* Custom Drop / Upload Area */}
            <div
              onClick={() => !isBusy && fileInputRef.current?.click()}
              style={{
                border: `2px dashed ${selectedFile ? '#00C8FF' : 'rgba(0, 200, 255, 0.3)'}`,
                borderRadius: '8px',
                padding: '1.5rem 1rem',
                textAlign: 'center',
                backgroundColor: selectedFile ? 'rgba(22, 139, 255, 0.12)' : '#071426',
                cursor: isBusy ? 'not-allowed' : 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              <span className="material-symbols-outlined" style={{
                fontSize: '36px',
                color: selectedFile ? '#00C8FF' : '#9DB0C9',
                marginBottom: '6px'
              }}>
                {selectedFile ? 'video_file' : 'cloud_upload'}
              </span>

              {selectedFile ? (
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#EAF2FF', wordBreak: 'break-all' }}>
                    {selectedFile.name}
                  </div>
                  <div style={{ fontSize: '11px', color: '#9DB0C9', marginTop: '3px' }}>
                    {(selectedFile.size / 1024 / 1024).toFixed(2)} MB • {selectedFile.type || 'video/mp4'}
                  </div>
                  <div style={{ fontSize: '10.5px', color: '#00C8FF', marginTop: '6px', fontWeight: 600 }}>
                    Click to choose a different video
                  </div>
                </div>
              ) : (
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#EAF2FF' }}>
                    Click to Choose Traffic Video
                  </div>
                  <div style={{ fontSize: '11px', color: '#9DB0C9', marginTop: '4px' }}>
                    Supports MP4, AVI, MOV (H.264 / AVC)
                  </div>
                </div>
              )}
            </div>

            {/* Sample Video Quick-Load Helper */}
            <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <button
                type="button"
                onClick={handleLoadSampleVideo}
                disabled={isBusy}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#00C8FF',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  textDecoration: 'underline',
                  cursor: isBusy ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: 0
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '14px' }}>smart_display</span>
                Load System Sample Clip (test.mp4)
              </button>

              {useSampleVideo && (
                <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#4ade80', backgroundColor: 'rgba(74, 222, 128, 0.15)', border: '1px solid rgba(74, 222, 128, 0.3)', padding: '2px 8px', borderRadius: '4px' }}>
                  Sample Loaded
                </span>
              )}
            </div>

            {/* Validation Error Banner */}
            {fileValidationErr && (
              <div style={{
                marginTop: '10px',
                padding: '8px 12px',
                borderRadius: '6px',
                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                color: '#f87171',
                fontSize: '11.5px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}>
                <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>error</span>
                <span>{fileValidationErr}</span>
              </div>
            )}

            {/* Execution Trigger Button */}
            <button
              onClick={handleStartProcessing}
              disabled={isBusy || !selectedFile || !selectedCameraId}
              style={{
                marginTop: '1.25rem',
                width: '100%',
                padding: '12px 18px',
                borderRadius: '8px',
                background: isBusy || !selectedFile || !selectedCameraId ? '#071426' : 'linear-gradient(135deg, #168BFF 0%, #00C8FF 100%)',
                color: isBusy || !selectedFile || !selectedCameraId ? '#9DB0C9' : '#050D1B',
                border: isBusy || !selectedFile || !selectedCameraId ? '1px solid rgba(0, 200, 255, 0.2)' : 'none',
                fontSize: '13.5px',
                fontWeight: 800,
                letterSpacing: '0.04em',
                cursor: isBusy || !selectedFile || !selectedCameraId ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: isBusy || !selectedFile ? 'none' : '0 4px 16px rgba(0, 200, 255, 0.35)',
                transition: 'all 0.15s ease'
              }}
            >
              <span
                className={`material-symbols-outlined ${isBusy ? 'animate-spin' : ''}`}
                style={{ fontSize: '18px' }}
              >
                {isBusy ? 'sync' : 'play_arrow'}
              </span>
              <span>{isBusy ? 'EXECUTING AI PIPELINE...' : 'START AI PROCESSING'}</span>
            </button>
          </div>

          {/* Card 3: Execution State & Stepper */}
          <div style={{
            backgroundColor: '#0D1B2D',
            borderRadius: '12px',
            border: '1px solid rgba(0, 200, 255, 0.2)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
            padding: '1.25rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="material-symbols-outlined" style={{ color: '#00C8FF', fontSize: '20px' }}>account_tree</span>
                <h2 style={{ fontSize: '14px', fontWeight: 800, color: '#EAF2FF', margin: 0, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Pipeline Stages
                </h2>
              </div>
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#00C8FF' }}>
                {jobState.progress_percent}%
              </span>
            </div>

            {/* Linear Progress Bar */}
            <div style={{ width: '100%', height: '6px', backgroundColor: '#071426', borderRadius: '3px', overflow: 'hidden', marginBottom: '12px', border: '1px solid rgba(0, 200, 255, 0.15)' }}>
              <div style={{
                width: `${jobState.progress_percent}%`,
                height: '100%',
                background: jobState.status === 'FAILED' ? '#ef4444' : jobState.status === 'COMPLETED' ? '#4ade80' : 'linear-gradient(90deg, #168BFF, #00C8FF)',
                transition: 'width 0.4s ease'
              }} />
            </div>

            {/* Active Stage Label Notice */}
            {jobState.stage_label && (
              <div style={{
                fontSize: '11.5px',
                fontWeight: 600,
                color: jobState.status === 'FAILED' ? '#f87171' : '#00C8FF',
                backgroundColor: jobState.status === 'FAILED' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(0, 200, 255, 0.12)',
                border: `1px solid ${jobState.status === 'FAILED' ? 'rgba(239, 68, 68, 0.3)' : 'rgba(0, 200, 255, 0.25)'}`,
                padding: '7px 12px',
                borderRadius: '6px',
                marginBottom: '12px'
              }}>
                {jobState.stage_label}
              </div>
            )}

            {/* Stepper Checklist */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {STAGES.map((st, idx) => {
                const stageOrder = ['VIDEO_LOADING', 'MODEL_INITIALIZATION', 'AI_PERCEPTION', 'BYTETRACK_TRACKING', 'PADDLE_OCR', 'REID_EMBEDDING', 'DATABASE_INGESTION'];
                const currentStageIdx = stageOrder.indexOf(jobState.stage);
                const thisIdx = idx;

                let isCompleted = false;
                let isCurrent = false;

                if (jobState.status === 'COMPLETED') {
                  isCompleted = true;
                } else if (jobState.status === 'PROCESSING') {
                  if (thisIdx < currentStageIdx) isCompleted = true;
                  else if (thisIdx === currentStageIdx) isCurrent = true;
                }

                return (
                  <div
                    key={st.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      backgroundColor: isCurrent ? 'rgba(0, 200, 255, 0.12)' : 'transparent',
                      color: isCompleted ? '#4ade80' : isCurrent ? '#00C8FF' : '#9DB0C9',
                      fontSize: '11.5px',
                      fontWeight: isCurrent || isCompleted ? 700 : 500,
                      border: isCurrent ? '1px solid rgba(0, 200, 255, 0.25)' : '1px solid transparent'
                    }}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                      {isCompleted ? 'check_circle' : isCurrent ? 'sync' : 'radio_button_unchecked'}
                    </span>
                    <span>{st.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

        </div>

        {/* ========================================================= */}
        {/* RIGHT COLUMN: PROCESSED VIDEO & REAL TELEMETRY RESULTS    */}
        {/* ========================================================= */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* Card A: Annotated Processed Video Player */}
          <div style={{
            backgroundColor: '#0D1B2D',
            borderRadius: '12px',
            border: '1px solid rgba(0, 200, 255, 0.2)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
            padding: '1.25rem'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="material-symbols-outlined" style={{ color: '#00C8FF', fontSize: '20px' }}>preview</span>
                <h2 style={{ fontSize: '14px', fontWeight: 800, color: '#EAF2FF', margin: 0, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  AI Annotated Video Output
                </h2>
              </div>

              {jobState.status === 'COMPLETED' && (
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#4ade80', backgroundColor: 'rgba(74, 222, 128, 0.15)', border: '1px solid rgba(74, 222, 128, 0.3)', padding: '2px 8px', borderRadius: '4px' }}>
                  H.264 Web Stream Ready
                </span>
              )}
            </div>

            {/* Video Canvas / Player Area */}
            <div style={{
              width: '100%',
              minHeight: '380px',
              backgroundColor: '#071426',
              borderRadius: '8px',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              border: '1px solid rgba(0, 200, 255, 0.15)'
            }}>
              {jobState.status === 'COMPLETED' && jobState.video_url ? (
                <video
                  key={jobState.video_url}
                  controls
                  autoPlay
                  loop
                  muted
                  playsInline
                  style={{ width: '100%', maxHeight: '540px', objectFit: 'contain' }}
                  src={jobState.video_url}
                >
                  Your browser does not support HTML5 video streaming.
                </video>
              ) : isBusy ? (
                <div style={{ textAlign: 'center', color: '#9DB0C9', padding: '2rem' }}>
                  <div style={{
                    width: '48px',
                    height: '48px',
                    border: '3px solid rgba(0, 200, 255, 0.2)',
                    borderTop: '3px solid #00C8FF',
                    borderRadius: '50%',
                    margin: '0 auto 1rem auto',
                    animation: 'spin 1s linear infinite'
                  }} />
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#EAF2FF' }}>
                    Executing AI Neural Models...
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#9DB0C9', marginTop: '4px' }}>
                    {jobState.stage_label || 'Detecting vehicles, tracking bounding boxes, and reading plates'}
                  </div>
                </div>
              ) : jobState.status === 'FAILED' ? (
                <div style={{ textAlign: 'center', color: '#f87171', padding: '2rem' }}>
                  <span className="material-symbols-outlined" style={{ fontSize: '48px', color: '#ef4444', marginBottom: '8px' }}>error</span>
                  <div style={{ fontSize: '14px', fontWeight: 700 }}>Processing Failed</div>
                  <div style={{ fontSize: '11.5px', color: '#9DB0C9', marginTop: '4px', maxWidth: '420px', margin: '4px auto 0 auto' }}>
                    {jobState.error || 'An unexpected error occurred during execution.'}
                  </div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', color: '#9DB0C9', padding: '2rem' }}>
                  <span className="material-symbols-outlined" style={{ fontSize: '48px', color: '#00C8FF', marginBottom: '8px' }}>videocam</span>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#EAF2FF' }}>
                    Ready for Video Input
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#9DB0C9', marginTop: '4px' }}>
                    Select a camera node and upload traffic footage to view annotated output.
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Card B: Real AI Telemetry Metrics */}
          {jobState.metrics && (
            <div style={{
              backgroundColor: '#0D1B2D',
              borderRadius: '12px',
              border: '1px solid rgba(0, 200, 255, 0.2)',
              boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
              padding: '1.25rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className="material-symbols-outlined" style={{ color: '#00C8FF', fontSize: '20px' }}>analytics</span>
                  <h2 style={{ fontSize: '14px', fontWeight: 800, color: '#EAF2FF', margin: 0, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Real AI Perception Metrics
                  </h2>
                </div>

                <div style={{ fontSize: '11px', color: '#9DB0C9', fontWeight: 600 }}>
                  Device: <strong style={{ color: '#00C8FF' }}>{jobState.metrics.device?.toUpperCase() || 'GPU'}</strong> • Time: <strong style={{ color: '#00C8FF' }}>{jobState.metrics.processing_time_sec}s</strong> ({jobState.metrics.pipeline_fps} FPS)
                </div>
              </div>

              {/* 6 Grid Metrics */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px', marginBottom: '16px' }}>
                <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: '#071426', border: '1px solid rgba(0, 200, 255, 0.15)' }}>
                  <div style={{ fontSize: '10.5px', color: '#9DB0C9', fontWeight: 700, textTransform: 'uppercase' }}>Vehicles Detected</div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: '#00C8FF', marginTop: '3px' }}>
                    {jobState.metrics.vehicles_detected ?? 'N/A'}
                  </div>
                </div>

                <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: '#071426', border: '1px solid rgba(0, 200, 255, 0.15)' }}>
                  <div style={{ fontSize: '10.5px', color: '#9DB0C9', fontWeight: 700, textTransform: 'uppercase' }}>ByteTrack Tracks</div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: '#168BFF', marginTop: '3px' }}>
                    {jobState.metrics.vehicle_tracks ?? 'N/A'}
                  </div>
                </div>

                <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: '#071426', border: '1px solid rgba(0, 200, 255, 0.15)' }}>
                  <div style={{ fontSize: '10.5px', color: '#9DB0C9', fontWeight: 700, textTransform: 'uppercase' }}>Plate Detections</div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: '#38bdf8', marginTop: '3px' }}>
                    {jobState.metrics.plate_detections ?? 'N/A'}
                  </div>
                </div>

                <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: '#071426', border: '1px solid rgba(0, 200, 255, 0.15)' }}>
                  <div style={{ fontSize: '10.5px', color: '#9DB0C9', fontWeight: 700, textTransform: 'uppercase' }}>OCR Reads</div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: '#4ade80', marginTop: '3px' }}>
                    {jobState.metrics.successful_ocr_reads ?? 'N/A'}
                  </div>
                </div>

                <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: '#071426', border: '1px solid rgba(0, 200, 255, 0.15)' }}>
                  <div style={{ fontSize: '10.5px', color: '#9DB0C9', fontWeight: 700, textTransform: 'uppercase' }}>Re-ID Embeddings</div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: '#c084fc', marginTop: '3px' }}>
                    {jobState.metrics.reid_embeddings ?? 'N/A'}
                  </div>
                </div>

                <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: '#071426', border: '1px solid rgba(0, 200, 255, 0.15)' }}>
                  <div style={{ fontSize: '10.5px', color: '#9DB0C9', fontWeight: 700, textTransform: 'uppercase' }}>DB Observations</div>
                  <div style={{ fontSize: '20px', fontWeight: 900, color: '#fb923c', marginTop: '3px' }}>
                    {jobState.metrics.db_ingested_observations ?? 'N/A'}
                  </div>
                </div>
              </div>

              {/* Detections Records List */}
              {Array.isArray(jobState.metrics.detections) && jobState.metrics.detections.length > 0 && (
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: '#EAF2FF', marginBottom: '8px' }}>
                    Confirmed Track Observations ({jobState.metrics.detections.length})
                  </div>
                  <div style={{ maxHeight: '200px', overflowY: 'auto', border: '1px solid rgba(0, 200, 255, 0.15)', borderRadius: '8px', backgroundColor: '#071426' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', textAlign: 'left' }}>
                      <thead style={{ backgroundColor: '#050D1B', position: 'sticky', top: 0, zIndex: 10 }}>
                        <tr style={{ borderBottom: '1px solid rgba(0, 200, 255, 0.15)' }}>
                          <th style={{ padding: '8px 12px', color: '#00C8FF' }}>Track ID</th>
                          <th style={{ padding: '8px 12px', color: '#00C8FF' }}>Vehicle Class</th>
                          <th style={{ padding: '8px 12px', color: '#00C8FF' }}>Plate OCR</th>
                          <th style={{ padding: '8px 12px', color: '#00C8FF' }}>Status</th>
                          <th style={{ padding: '8px 12px', color: '#00C8FF' }}>Frames</th>
                          <th style={{ padding: '8px 12px', color: '#00C8FF' }}>Re-ID Samples</th>
                        </tr>
                      </thead>
                      <tbody>
                        {jobState.metrics.detections.map((d) => (
                          <tr key={d.track_id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.05)', transition: 'background-color 0.15s' }}>
                            <td style={{ padding: '8px 12px', fontWeight: 700, color: '#00C8FF', fontFamily: 'var(--font-mono)' }}>
                              #{d.track_id}
                            </td>
                            <td style={{ padding: '8px 12px', textTransform: 'capitalize', color: '#EAF2FF' }}>
                              {d.vehicle_class}
                            </td>
                            <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 700, color: '#00C8FF' }}>
                              {d.plate_text || <span style={{ color: '#9DB0C9' }}>None</span>}
                            </td>
                            <td style={{ padding: '8px 12px' }}>
                              <span style={{
                                padding: '2px 8px',
                                borderRadius: '4px',
                                fontSize: '10px',
                                fontWeight: 700,
                                backgroundColor: d.plate_status === 'stable' ? 'rgba(74, 222, 128, 0.15)' : 'rgba(157, 176, 201, 0.15)',
                                color: d.plate_status === 'stable' ? '#4ade80' : '#9DB0C9',
                                border: `1px solid ${d.plate_status === 'stable' ? 'rgba(74, 222, 128, 0.3)' : 'rgba(157, 176, 201, 0.25)'}`
                              }}>
                                {d.plate_status}
                              </span>
                            </td>
                            <td style={{ padding: '8px 12px', color: '#9DB0C9' }}>
                              {d.frame_count}
                            </td>
                            <td style={{ padding: '8px 12px', color: '#c084fc', fontWeight: 600 }}>
                              {d.reid_count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Cross-Navigation Actions */}
                  <div style={{ display: 'flex', gap: '10px', marginTop: '14px', flexWrap: 'wrap' }}>
                    {setRoute && (
                      <>
                        <button
                          onClick={() => setRoute('/tracking')}
                          style={{
                            padding: '8px 14px',
                            borderRadius: '8px',
                            backgroundColor: '#071426',
                            border: '1px solid rgba(0, 200, 255, 0.25)',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            color: '#00C8FF',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>radar</span>
                          View in Vehicle Tracking
                        </button>

                        <button
                          onClick={() => setRoute('/anpr')}
                          style={{
                            padding: '8px 14px',
                            borderRadius: '8px',
                            backgroundColor: '#071426',
                            border: '1px solid rgba(0, 200, 255, 0.25)',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            color: '#00C8FF',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>document_scanner</span>
                          View in ANPR Captures
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

        </div>

      </div>
    </div>
  );
}
