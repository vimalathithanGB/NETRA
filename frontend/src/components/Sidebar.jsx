import React from 'react';

export default function Sidebar({ currentRoute, setRoute, currentOfficer, onLogout, onReplayIntro }) {
  const menuItems = [
    { path: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { path: '/cameras', label: 'Live Cameras', icon: 'videocam' },
    { path: '/anpr', label: 'ANPR Detection', icon: 'document_scanner' },
    { path: '/tracking', label: 'Vehicle Tracking', icon: 'radar' },
    { path: '/video-testing', label: 'Live Video Testing', icon: 'smart_display' }
  ];

  return (
    <aside style={{
      width: '260px',
      minWidth: '260px',
      backgroundColor: '#050D1B',
      color: '#EAF2FF',
      borderRight: '1px solid rgba(0, 200, 255, 0.15)',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      height: '100vh',
      overflowY: 'auto',
      overflowX: 'hidden',
      zIndex: 40,
      flexShrink: 0
    }}>
      {/* Sidebar Header: NETRA Branding */}
      <div>
        <div style={{
          padding: '1.25rem 1.25rem 1rem 1.25rem',
          borderBottom: '1px solid rgba(0, 200, 255, 0.12)'
        }}>
          {/* Saffron-White-Green Micro Indicator */}
          <div style={{ display: 'flex', width: '100%', height: '3px', marginBottom: '12px', borderRadius: '2px', overflow: 'hidden' }}>
            <div style={{ backgroundColor: '#ff9933', width: '33.33%', height: '100%' }} />
            <div style={{ backgroundColor: '#ffffff', width: '33.34%', height: '100%' }} />
            <div style={{ backgroundColor: '#138808', width: '33.33%', height: '100%' }} />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '6px',
              backgroundColor: '#003366',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#ffffff',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.4)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              position: 'relative',
              flexShrink: 0
            }}>
              <span style={{ fontWeight: 900, fontSize: '16px', letterSpacing: '0.04em' }}>IN</span>
              <div style={{
                position: 'absolute',
                top: '-2px',
                right: '-2px',
                width: '8px',
                height: '8px',
                borderRadius: '9999px',
                backgroundColor: '#ff7a1a',
                border: '1px solid #ffffff'
              }} />
            </div>

            <div>
              <div style={{
                fontSize: '18px',
                fontWeight: 900,
                color: '#ffffff',
                letterSpacing: '0.04em',
                lineHeight: 1.1
              }}>
                NETRA
              </div>
              <div style={{
                fontSize: '9.5px',
                color: '#94a3b8',
                fontWeight: 500,
                lineHeight: 1.2,
                marginTop: '2px'
              }}>
                Networked Engine for Traffic Recognition &amp; Analytics
              </div>
            </div>
          </div>

          <div style={{
            marginTop: '10px',
            fontSize: '9.5px',
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
            color: '#00C8FF',
            backgroundColor: 'rgba(0, 200, 255, 0.08)',
            padding: '3px 8px',
            borderRadius: '4px',
            border: '1px solid rgba(0, 200, 255, 0.25)',
            display: 'inline-block'
          }}>
            MoRTH Command Console
          </div>
        </div>

        {/* Navigation items displayed vertically */}
        <div style={{ padding: '0.75rem 0.6rem' }}>
          <div style={{
            fontSize: '10px',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            color: '#9DB0C9',
            padding: '0 0.65rem 0.5rem 0.65rem'
          }}>
            Navigation
          </div>

          <nav style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {menuItems.map((item) => {
              const isActive = currentRoute === item.path || (item.path === '/dashboard' && currentRoute === '/');
              return (
                <button
                  key={item.path}
                  onClick={() => setRoute(item.path)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    padding: '0.65rem 0.75rem',
                    borderRadius: '6px',
                    fontSize: '12.5px',
                    fontWeight: isActive ? 700 : 500,
                    color: isActive ? '#ffffff' : '#9DB0C9',
                    background: isActive ? 'linear-gradient(90deg, rgba(22, 139, 255, 0.28) 0%, rgba(0, 200, 255, 0.08) 100%)' : 'transparent',
                    border: 'none',
                    borderLeft: isActive ? '3px solid #00C8FF' : '3px solid transparent',
                    boxShadow: isActive ? '0 0 16px rgba(0, 200, 255, 0.15)' : 'none',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                    textAlign: 'left'
                  }}
                  onMouseOver={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.backgroundColor = 'rgba(22, 139, 255, 0.14)';
                      e.currentTarget.style.color = '#EAF2FF';
                      const icon = e.currentTarget.querySelector('.material-symbols-outlined');
                      if (icon) icon.style.color = '#00C8FF';
                    }
                  }}
                  onMouseOut={(e) => {
                    if (!isActive) {
                      e.currentTarget.style.backgroundColor = 'transparent';
                      e.currentTarget.style.color = '#9DB0C9';
                      const icon = e.currentTarget.querySelector('.material-symbols-outlined');
                      if (icon) icon.style.color = '#9DB0C9';
                    }
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span className="material-symbols-outlined" style={{
                      fontSize: '17px',
                      color: isActive ? '#00C8FF' : '#9DB0C9',
                      transition: 'color 0.15s ease'
                    }}>
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </div>

                  {item.badge && (
                    <span style={{
                      fontSize: '10px',
                      fontWeight: 700,
                      backgroundColor: '#dc2626',
                      color: '#ffffff',
                      padding: '1px 6px',
                      borderRadius: '9999px'
                    }}>
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Sidebar Footer: Officer Profile & Logout */}
      <div style={{
        padding: '0.9rem',
        borderTop: '1px solid rgba(0, 200, 255, 0.15)',
        backgroundColor: '#050D1B'
      }}>
        <div style={{
          padding: '8px 10px',
          backgroundColor: '#0D1B2D',
          borderRadius: '8px',
          border: '1px solid rgba(0, 200, 255, 0.15)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '10px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{
              width: '32px',
              height: '32px',
              borderRadius: '6px',
              backgroundColor: '#071426',
              color: '#00C8FF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid rgba(0, 200, 255, 0.35)',
              boxShadow: '0 0 10px rgba(0, 200, 255, 0.2)'
            }}>
              <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>person</span>
            </div>
            <div>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#EAF2FF', lineHeight: 1.2 }}>
                {currentOfficer?.name || 'Chief Officer'}
              </div>
              <div style={{ fontSize: '10px', color: '#9DB0C9', fontFamily: 'var(--font-mono)' }}>
                {currentOfficer?.badgeId || 'GOV-IN-7741'}
              </div>
            </div>
          </div>

          <div style={{
            width: '8px',
            height: '8px',
            borderRadius: '9999px',
            backgroundColor: '#00C8FF',
            boxShadow: '0 0 8px #00C8FF'
          }} className="animate-pulse-subtle" title="Officer Session Active" />
        </div>

        {onReplayIntro && (
          <button
            onClick={onReplayIntro}
            style={{
              width: '100%',
              padding: '0.45rem',
              backgroundColor: 'rgba(0, 200, 255, 0.08)',
              color: '#00C8FF',
              border: '1px solid rgba(0, 200, 255, 0.25)',
              borderRadius: '6px',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              marginBottom: '8px',
              transition: 'all 0.15s ease'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(0, 200, 255, 0.18)';
              e.currentTarget.style.borderColor = '#00C8FF';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor = 'rgba(0, 200, 255, 0.08)';
              e.currentTarget.style.borderColor = 'rgba(0, 200, 255, 0.25)';
            }}
          >
            <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>play_circle</span>
            <span>Intro Animation</span>
          </button>
        )}

        <button
          onClick={onLogout}
          style={{
            width: '100%',
            padding: '0.55rem',
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            color: '#f87171',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            borderRadius: '6px',
            fontSize: '11.5px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            transition: 'all 0.15s ease'
          }}
          onMouseOver={(e) => {
            e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.25)';
            e.currentTarget.style.color = '#ffffff';
          }}
          onMouseOut={(e) => {
            e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.12)';
            e.currentTarget.style.color = '#f87171';
          }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>logout</span>
          <span>Sign Out of Portal</span>
        </button>
      </div>
    </aside>
  );
}
