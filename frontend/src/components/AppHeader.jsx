import React, { useState, useEffect } from 'react';

export default function AppHeader({
  language,
  setLanguage,
  fontScale,
  setFontScale,
  highContrast,
  setHighContrast,
  currentOfficer,
  onLogout,
  onReplayIntro
}) {
  const [currentTime, setCurrentTime] = useState('');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const options = {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      };
      const dateStr = now.toLocaleDateString('en-GB', options).replace(',', '');
      setCurrentTime(`${dateStr} IST`);
    };

    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <header style={{
      backgroundColor: '#050D1B',
      borderBottom: '1px solid rgba(0, 200, 255, 0.15)',
      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.4)',
      position: 'sticky',
      top: 0,
      zIndex: 30,
      width: '100%'
    }}>
      {/* Top Tricolor Accent Stripe */}
      <div style={{ display: 'flex', width: '100%', height: '3px' }}>
        <div style={{ backgroundColor: '#ff9933', width: '33.33%', height: '100%' }} />
        <div style={{ backgroundColor: '#ffffff', width: '33.34%', height: '100%' }} />
        <div style={{ backgroundColor: '#138808', width: '33.33%', height: '100%' }} />
      </div>

      {/* Main Top Header Content */}
      <div style={{
        padding: '0.55rem 1.5rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '0.75rem'
      }}>
        {/* Left: Ministry & Portal Title */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {/* Emblem Icon */}
          <div style={{
            width: '32px',
            height: '32px',
            borderRadius: '6px',
            backgroundColor: '#0D1B2D',
            border: '1px solid rgba(0, 200, 255, 0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 10px rgba(0, 200, 255, 0.15)'
          }} title="Government of India">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path d="M12 2L9 7H15L12 2Z" fill="#00C8FF" />
              <rect x="7" y="9" width="10" height="6" rx="1" fill="#00C8FF" />
              <circle cx="12" cy="12" r="1.5" fill="#ffffff" />
              <rect x="4" y="16" width="16" height="2" fill="#00C8FF" />
              <rect x="6" y="19" width="12" height="1.5" fill="#ff9933" />
            </svg>
          </div>

          <div>
            <div style={{
              fontSize: '11px',
              fontWeight: 700,
              color: '#00C8FF',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}>
              <span>भारत सरकार</span>
              <span style={{ color: 'rgba(255, 255, 255, 0.2)' }}>|</span>
              <span>Government of India</span>
              <span style={{ color: 'rgba(255, 255, 255, 0.2)' }}>•</span>
              <span style={{ color: '#9DB0C9', fontWeight: 500 }}>Ministry of Road Transport and Highways (MoRTH)</span>
            </div>
            <div style={{ fontSize: '13px', fontWeight: 800, color: '#EAF2FF' }}>
              National Traffic Command Center Console
            </div>
          </div>
        </div>

        {/* Right: Telemetry Time | 24x7 Control Room | Help | SIH 2026 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '11px' }}>
          {/* Live Clock */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#EAF2FF', fontFamily: 'var(--font-mono)' }}>
            <span className="material-symbols-outlined" style={{ fontSize: '15px', color: '#00C8FF' }}>schedule</span>
            <span>{currentTime || '19-Sep-2026 | 09:30:00 IST'}</span>
          </div>

          <span style={{ color: 'rgba(255, 255, 255, 0.2)' }}>|</span>

          {/* 24x7 Control Room */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <span style={{
              width: '7px',
              height: '7px',
              borderRadius: '9999px',
              backgroundColor: '#4ade80',
              boxShadow: '0 0 8px #4ade80'
            }} className="animate-pulse-subtle" />
            <span style={{ fontWeight: 700, color: '#4ade80' }}>24x7 Control Room Active</span>
          </div>

          <span style={{ color: 'rgba(255, 255, 255, 0.2)' }}>|</span>

          {/* SIH 2026 Pill */}
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            padding: '2px 8px',
            backgroundColor: 'rgba(22, 139, 255, 0.15)',
            border: '1px solid rgba(0, 200, 255, 0.3)',
            color: '#00C8FF',
            borderRadius: '4px',
            fontSize: '10.5px',
            fontWeight: 700
          }}>
            <span style={{ width: '5px', height: '5px', borderRadius: '9999px', backgroundColor: '#00C8FF' }} className="animate-pulse-subtle" />
            <span>SIH 2026</span>
          </div>

          {/* Replay Intro Animation Button */}
          {onReplayIntro && (
            <button
              onClick={onReplayIntro}
              title="Replay NETRA Intro Animation"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '2px 8px',
                backgroundColor: 'rgba(0, 200, 255, 0.1)',
                border: '1px solid rgba(0, 200, 255, 0.3)',
                color: '#00C8FF',
                borderRadius: '4px',
                fontSize: '10.5px',
                fontWeight: 700,
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
              onMouseOver={(e) => { e.currentTarget.style.backgroundColor = 'rgba(0, 200, 255, 0.25)'; }}
              onMouseOut={(e) => { e.currentTarget.style.backgroundColor = 'rgba(0, 200, 255, 0.1)'; }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '13px' }}>play_circle</span>
              <span>Replay Intro</span>
            </button>
          )}

          <span style={{ color: 'rgba(255, 255, 255, 0.2)' }}>|</span>

          {/* Language & Accessibility Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              onClick={() => setLanguage && setLanguage(language === 'en' ? 'hi' : 'en')}
              style={{
                background: '#0D1B2D',
                border: '1px solid rgba(0, 200, 255, 0.25)',
                padding: '3px 8px',
                borderRadius: '4px',
                fontSize: '10.5px',
                fontWeight: 600,
                color: '#EAF2FF',
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
              onMouseOver={(e) => { e.currentTarget.style.borderColor = '#00C8FF'; }}
              onMouseOut={(e) => { e.currentTarget.style.borderColor = 'rgba(0, 200, 255, 0.25)'; }}
            >
              {language === 'en' ? 'हिंदी' : 'English'}
            </button>

            <button
              onClick={() => setFontScale && setFontScale(fontScale === 'md' ? 'lg' : 'md')}
              title="Toggle Font Size"
              style={{
                background: '#0D1B2D',
                border: '1px solid rgba(0, 200, 255, 0.25)',
                padding: '3px 8px',
                borderRadius: '4px',
                fontSize: '10.5px',
                fontWeight: 700,
                color: '#EAF2FF',
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
              onMouseOver={(e) => { e.currentTarget.style.borderColor = '#00C8FF'; }}
              onMouseOut={(e) => { e.currentTarget.style.borderColor = 'rgba(0, 200, 255, 0.25)'; }}
            >
              A{fontScale === 'lg' ? '-' : '+'}
            </button>
          </div>

          {/* Sign out small action */}
          <button
            onClick={onLogout}
            title="Lock & Exit to Login Portal"
            style={{
              background: 'none',
              border: 'none',
              color: '#9DB0C9',
              cursor: 'pointer',
              padding: '2px 4px',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11px',
              fontWeight: 600,
              transition: 'color 0.15s ease'
            }}
            onMouseOver={(e) => { e.currentTarget.style.color = '#f87171'; }}
            onMouseOut={(e) => { e.currentTarget.style.color = '#9DB0C9'; }}
          >
            <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>lock</span>
            <span>Lock</span>
          </button>
        </div>
      </div>
    </header>
  );
}
