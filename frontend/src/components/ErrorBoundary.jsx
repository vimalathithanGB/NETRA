import React from 'react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            height: '100%',
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#071426',
            color: '#EAF2FF',
            padding: '24px',
            textAlign: 'center',
            boxSizing: 'border-box'
          }}
        >
          <div
            style={{
              padding: '28px',
              borderRadius: '12px',
              background: 'rgba(7, 20, 38, 0.95)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)',
              maxWidth: '520px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px'
            }}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: '42px', color: '#ef4444' }}
            >
              error
            </span>
            <strong style={{ fontSize: '16px', color: '#f8fafc', letterSpacing: '0.5px' }}>
              TACTICAL GRID RECOVERY
            </strong>
            <p style={{ fontSize: '12px', color: '#9DB0C9', margin: 0, lineHeight: 1.5 }}>
              A telemetry rendering error occurred while loading this module.
              The tactical operations grid is protected against system crash.
            </p>
            {this.state.error && (
              <pre
                style={{
                  fontSize: '11px',
                  fontFamily: 'monospace',
                  background: 'rgba(0,0,0,0.4)',
                  padding: '8px 12px',
                  borderRadius: '6px',
                  color: '#fca5a5',
                  maxWidth: '100%',
                  overflowX: 'auto',
                  margin: '4px 0'
                }}
              >
                {this.state.error.message || String(this.state.error)}
              </pre>
            )}
            <button
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              style={{
                marginTop: '8px',
                padding: '8px 18px',
                borderRadius: '8px',
                background: '#00C8FF',
                color: '#071426',
                border: 'none',
                fontWeight: 700,
                fontSize: '12px',
                cursor: 'pointer'
              }}
            >
              RELOAD MODULE
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
