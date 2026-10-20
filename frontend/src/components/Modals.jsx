import React, { useState } from 'react';

export default function Modals({
  activeModal,
  closeModal,
  onAddNotification
}) {
  const [advisoryCorridor, setAdvisoryCorridor] = useState('All Coimbatore Corridors');
  const [advisoryType, setAdvisoryType] = useState('Traffic Congestion');
  const [advisoryMessage, setAdvisoryMessage] = useState('Heavy congestion observed near Gandhipuram Central. Diversion via Avinashi Road recommended.');
  
  const [overrideCorridor, setOverrideCorridor] = useState('Avinashi Road Express Corridor (CAM_01 to KMCH)');
  const [officerPin, setOfficerPin] = useState('');
  const [overrideError, setOverrideError] = useState('');

  if (!activeModal) return null;

  const handleBroadcast = (e) => {
    e.preventDefault();
    onAddNotification(`Advisory Broadcasted to ${advisoryCorridor}: "${advisoryMessage.slice(0, 45)}..."`);
    closeModal();
  };

  const handleEmergencyOverride = (e) => {
    e.preventDefault();
    if (officerPin.length < 4) {
      setOverrideError('Please enter a valid 4-digit Officer Security PIN.');
      return;
    }
    setOverrideError('');
    onAddNotification(`EMERGENCY GREEN WAVE ACTIVATED: ${overrideCorridor}. Multi-factor audit log #NETRA-OV-${Math.floor(Math.random()*9000+1000)} generated.`);
    closeModal();
    setOfficerPin('');
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 100,
      backgroundColor: 'rgba(5, 13, 27, 0.8)',
      backdropFilter: 'blur(8px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '1rem'
    }}>
      <div style={{
        backgroundColor: '#0D1B2D',
        borderRadius: '16px',
        width: '100%',
        maxWidth: '520px',
        boxShadow: '0 20px 48px rgba(0, 0, 0, 0.6), 0 0 24px rgba(0, 200, 255, 0.12)',
        border: '1px solid rgba(0, 200, 255, 0.25)',
        overflow: 'hidden',
        animation: 'fadeIn 0.2s ease-out'
      }}>
        {/* Top tri-color strip */}
        <div className="tricorn-ribbon" style={{ height: '4px', width: '100%' }} />

        {/* Modal 1: Broadcast Advisory */}
        {activeModal === 'advisory' && (
          <div style={{ padding: '1.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(249, 115, 22, 0.15)',
                  border: '1px solid rgba(249, 115, 22, 0.3)',
                  color: '#fb923c',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <span className="material-symbols-outlined" style={{ fontSize: '24px' }}>campaign</span>
                </div>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#EAF2FF', margin: 0 }}>Broadcast Traffic Advisory</h3>
                  <p style={{ fontSize: '12px', color: '#9DB0C9', margin: '3px 0 0 0' }}>Dispatch urgent alerts to variable messaging signboards (VMS)</p>
                </div>
              </div>
              <button
                onClick={closeModal}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9DB0C9', padding: '4px' }}
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <form onSubmit={handleBroadcast}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#EAF2FF', marginBottom: '6px' }}>
                  Target Corridor / Display Network
                </label>
                <select
                  value={advisoryCorridor}
                  onChange={(e) => setAdvisoryCorridor(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.25)',
                    backgroundColor: '#071426',
                    color: '#EAF2FF',
                    fontSize: '13px',
                    outline: 'none'
                  }}
                >
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>All Coimbatore Corridors (142 Display Boards)</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Avinashi Road Express Corridor (CAM_01)</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Gandhipuram Central Hub (CAM_02)</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Sathy Road Egress Corridor (CAM_03)</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Trichy Road Arterial Loop</option>
                </select>
              </div>

              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#EAF2FF', marginBottom: '6px' }}>
                  Advisory Severity
                </label>
                <select
                  value={advisoryType}
                  onChange={(e) => setAdvisoryType(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.25)',
                    backgroundColor: '#071426',
                    color: '#EAF2FF',
                    fontSize: '13px',
                    outline: 'none'
                  }}
                >
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Traffic Congestion &amp; Speed Advisory</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Accident / Lane Clearance Alert</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Weather / Dense Fog Visibility Warning</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Emergency Route Diversion</option>
                </select>
              </div>

              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#EAF2FF', marginBottom: '6px' }}>
                  Signboard Message
                </label>
                <textarea
                  rows={3}
                  value={advisoryMessage}
                  onChange={(e) => setAdvisoryMessage(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.25)',
                    backgroundColor: '#071426',
                    color: '#EAF2FF',
                    fontSize: '13px',
                    outline: 'none',
                    resize: 'none'
                  }}
                  required
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={closeModal}
                  style={{
                    padding: '0.55rem 1.1rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.2)',
                    backgroundColor: '#071426',
                    color: '#9DB0C9',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    padding: '0.55rem 1.35rem',
                    borderRadius: '8px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #168BFF 0%, #00C8FF 100%)',
                    color: '#050D1B',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 4px 14px rgba(0, 200, 255, 0.35)'
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>send</span>
                  <span>Dispatch Advisory</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Modal 2: Emergency Override */}
        {activeModal === 'override' && (
          <div style={{ padding: '1.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  color: '#f87171',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <span className="material-symbols-outlined" style={{ fontSize: '24px' }}>warning</span>
                </div>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#fca5a5', margin: 0 }}>Emergency Signal Override</h3>
                  <p style={{ fontSize: '12px', color: '#9DB0C9', margin: '3px 0 0 0' }}>High-priority manual override for emergency response vehicles</p>
                </div>
              </div>
              <button
                onClick={closeModal}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9DB0C9', padding: '4px' }}
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div style={{
              padding: '0.75rem 1rem',
              backgroundColor: 'rgba(239, 68, 68, 0.1)',
              borderRadius: '8px',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              fontSize: '12px',
              color: '#fca5a5',
              marginBottom: '1rem',
              display: 'flex',
              gap: '8px'
            }}>
              <span className="material-symbols-outlined" style={{ fontSize: '18px', flexShrink: 0 }}>security</span>
              <span>
                WARNING: Signal overrides trigger automatic audit logging to the National Transport Directorate. Unauthorized overrides carry disciplinary penalties under IT Act.
              </span>
            </div>

            <form onSubmit={handleEmergencyOverride}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#EAF2FF', marginBottom: '6px' }}>
                  Target Green Corridor
                </label>
                <select
                  value={overrideCorridor}
                  onChange={(e) => setOverrideCorridor(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.25)',
                    backgroundColor: '#071426',
                    color: '#EAF2FF',
                    fontSize: '13px',
                    outline: 'none'
                  }}
                >
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Avinashi Road Express Corridor (CAM_01 to KMCH)</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Gandhipuram Central Arterial (CAM_02 to Medical College)</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Sathy Road Egress Corridor (CAM_03)</option>
                  <option style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>Trichy Road Emergency Transit Route</option>
                </select>
              </div>

              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#EAF2FF', marginBottom: '6px' }}>
                  Enter Officer Security PIN (4-Digits)
                </label>
                <input
                  type="password"
                  maxLength={6}
                  value={officerPin}
                  onChange={(e) => setOfficerPin(e.target.value)}
                  placeholder="••••"
                  style={{
                    width: '100%',
                    padding: '0.65rem 0.85rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.25)',
                    backgroundColor: '#071426',
                    color: '#EAF2FF',
                    fontSize: '16px',
                    letterSpacing: '0.25em',
                    outline: 'none'
                  }}
                  required
                />
                {overrideError && (
                  <div style={{ color: '#f87171', fontSize: '11px', marginTop: '4px' }}>{overrideError}</div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={closeModal}
                  style={{
                    padding: '0.55rem 1.1rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(0, 200, 255, 0.2)',
                    backgroundColor: '#071426',
                    color: '#9DB0C9',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    padding: '0.55rem 1.35rem',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#ef4444',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 4px 14px rgba(239, 68, 68, 0.35)'
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>bolt</span>
                  <span>Authorize Green Wave</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Modal 3: Compliance Report Generation */}
        {activeModal === 'compliance' && (
          <div style={{ padding: '1.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(0, 200, 255, 0.15)',
                  border: '1px solid rgba(0, 200, 255, 0.3)',
                  color: '#00C8FF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <span className="material-symbols-outlined" style={{ fontSize: '24px' }}>description</span>
                </div>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#EAF2FF', margin: 0 }}>SIH 2026 Compliance Audit</h3>
                  <p style={{ fontSize: '12px', color: '#9DB0C9', margin: '3px 0 0 0' }}>Generate certified government mobility telemetry audit</p>
                </div>
              </div>
              <button
                onClick={closeModal}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9DB0C9', padding: '4px' }}
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div style={{
              backgroundColor: '#071426',
              border: '1px solid rgba(0, 200, 255, 0.2)',
              borderRadius: '8px',
              padding: '1rem',
              marginBottom: '1.25rem',
              fontSize: '12px'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ color: '#9DB0C9' }}>Audit Reference:</span>
                <span style={{ fontWeight: 600, color: '#00C8FF', fontFamily: 'var(--font-mono)' }}>SIH-2026-AUDIT-992</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ color: '#9DB0C9' }}>Telemetry Node:</span>
                <span style={{ fontWeight: 600, color: '#EAF2FF' }}>Coimbatore Central Cluster #01</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ color: '#9DB0C9' }}>ANPR Precision Score:</span>
                <span style={{ fontWeight: 700, color: '#4ade80' }}>99.2% (ISO/IEC 27001)</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#9DB0C9' }}>Digital Signature:</span>
                <span style={{ fontWeight: 600, color: '#168BFF' }}>NIC-SHA256 Certified</span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={closeModal}
                style={{
                  padding: '0.55rem 1.1rem',
                  borderRadius: '8px',
                  border: '1px solid rgba(0, 200, 255, 0.2)',
                  backgroundColor: '#071426',
                  color: '#9DB0C9',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  onAddNotification('SIH 2026 Compliance Audit PDF exported to your local session downloads.');
                  closeModal();
                }}
                style={{
                  padding: '0.55rem 1.35rem',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #168BFF 0%, #00C8FF 100%)',
                  color: '#050D1B',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxShadow: '0 4px 14px rgba(0, 200, 255, 0.35)'
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>download</span>
                <span>Export Official PDF</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
