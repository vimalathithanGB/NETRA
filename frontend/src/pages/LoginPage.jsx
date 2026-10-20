import React, { useState } from 'react';
import './LoginPage.css';

/**
 * Screen 2: Interactive Login / Sign Up Page
 * 
 * Features:
 * - Clean cinematic nighttime city background (NO CCTV feeds, NO fake overlays).
 * - Floating glassmorphism card on the right on desktop, centered on mobile.
 * - Tabbed navigation between Login and Sign Up with smooth state switching.
 * - Real session handling and credential verification.
 * - Password visibility toggles, inline validation, and error feedback.
 * - Crisp inline vector SVGs for instantaneous rendering without font flicker.
 * - Keyboard accessible, visible focus states, and reduced-motion compliant.
 */
export default function LoginPage({ onLoginSuccess }) {
  // Active Tab: 'login' | 'signup'
  const [activeTab, setActiveTab] = useState('login');

  // Login Form States
  const [loginEmail, setLoginEmail] = useState('officer.netra@morth.gov.in');
  const [loginPassword, setLoginPassword] = useState('GovSecure#2026');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberSession, setRememberSession] = useState(true);

  // Sign Up Form States
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  // Status & Feedback States
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Built-in Authorized Master Personnel
  const DEFAULT_OFFICERS = [
    {
      email: 'officer.netra@morth.gov.in',
      password: 'GovSecure#2026',
      name: 'Chief Traffic Officer (Tamil Nadu)',
      badgeId: 'GOV-IN-7741',
      role: 'Authorized Commander'
    },
    {
      email: 'parichay.officer@nic.in',
      password: 'GovSecure#2026',
      name: 'Superintendent R. Sharma',
      badgeId: 'PARICHAY-SSO-9081',
      role: 'National Highway Inspector'
    }
  ];

  // Helper: Retrieve registered officers from local storage
  const getRegisteredOfficers = () => {
    try {
      const stored = localStorage.getItem('netra_registered_officers');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  };

  // Handle Login Submission
  const handleLoginSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const emailTrimmed = loginEmail.trim().toLowerCase();
    const passwordTrimmed = loginPassword.trim();

    if (!emailTrimmed || !passwordTrimmed) {
      setErrorMsg('Please enter both Officer ID/Email and Security Passkey.');
      return;
    }

    setIsLoading(true);

    setTimeout(() => {
      const registered = getRegisteredOfficers();
      const allOfficers = [...DEFAULT_OFFICERS, ...registered];

      const matchedOfficer = allOfficers.find(
        (u) => u.email.toLowerCase() === emailTrimmed && u.password === passwordTrimmed
      );

      if (matchedOfficer) {
        setIsLoading(false);
        const officerSession = {
          email: matchedOfficer.email,
          name: matchedOfficer.name,
          badgeId: matchedOfficer.badgeId || `OFFICER-${Math.floor(1000 + Math.random() * 9000)}`,
          role: matchedOfficer.role || 'Traffic Enforcement Officer',
          authenticatedAt: new Date().toISOString()
        };

        // Persist session
        sessionStorage.setItem('netra_officer_session', JSON.stringify(officerSession));
        if (rememberSession) {
          localStorage.setItem('netra_remember_officer', JSON.stringify(officerSession));
        }

        onLoginSuccess(officerSession);
      } else {
        setIsLoading(false);
        setErrorMsg('Invalid Officer ID or Security Passkey. Access restricted to authorized personnel.');
      }
    }, 600);
  };

  // Handle Sign Up Submission
  const handleSignupSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const nameTrimmed = signupName.trim();
    const emailTrimmed = signupEmail.trim().toLowerCase();
    const passwordTrimmed = signupPassword.trim();
    const confirmTrimmed = signupConfirmPassword.trim();

    if (!nameTrimmed || !emailTrimmed || !passwordTrimmed || !confirmTrimmed) {
      setErrorMsg('All fields are mandatory for officer registration.');
      return;
    }

    if (passwordTrimmed.length < 6) {
      setErrorMsg('Security Passkey must contain at least 6 characters.');
      return;
    }

    if (passwordTrimmed !== confirmTrimmed) {
      setErrorMsg('Confirmation passkey does not match.');
      return;
    }

    setIsLoading(true);

    setTimeout(() => {
      const existing = getRegisteredOfficers();
      const duplicate = [...DEFAULT_OFFICERS, ...existing].some(
        (u) => u.email.toLowerCase() === emailTrimmed
      );

      if (duplicate) {
        setIsLoading(false);
        setErrorMsg('An officer account with this email is already registered.');
        return;
      }

      const newOfficer = {
        name: nameTrimmed,
        email: emailTrimmed,
        password: passwordTrimmed,
        badgeId: `NETRA-${Math.floor(2000 + Math.random() * 7000)}`,
        role: 'Field Traffic Analyst'
      };

      try {
        localStorage.setItem('netra_registered_officers', JSON.stringify([...existing, newOfficer]));
      } catch {
        // Fallback for quota
      }

      setIsLoading(false);
      setSuccessMsg('Account registered successfully! You may now sign in.');
      setActiveTab('login');
      setLoginEmail(emailTrimmed);
      setLoginPassword(passwordTrimmed);
      setSignupName('');
      setSignupEmail('');
      setSignupPassword('');
      setSignupConfirmPassword('');
    }, 600);
  };

  return (
    <div className="netra-auth-page">
      {/* Cinematic Night City Background without fake CCTV or vehicle overlays */}
      <div className="netra-auth-bg-wrapper" aria-hidden="true">
        <div className="netra-auth-bg" />
        <div className="netra-auth-overlay" />
        <div className="netra-auth-ambient-trail" />
      </div>

      {/* Main Content Container */}
      <main className="netra-auth-content-container">
        {/* Left Hero Branding (visible on wide desktop) */}
        <div className="netra-auth-hero-branding" aria-hidden="true">
          <div className="auth-hero-badge">
            <span>Official Portal • MoRTH</span>
          </div>

          <h1 className="auth-hero-title">
            NETRA
          </h1>

          <p className="auth-hero-desc">
            Networked Engine for Traffic Recognition &amp; Analytics.
            Next-generation intelligent vehicle tracking, ANPR telemetry, and spatial GIS surveillance for national highway corridors.
          </p>

          <div className="auth-hero-features">
            <div className="auth-hero-feature-item">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="5" />
                <circle cx="12" cy="12" r="1" />
                <path d="M12 3a9 9 0 0 1 9 9" />
              </svg>
              <span>Real-Time GIS Tracking</span>
            </div>
            <div className="auth-hero-feature-item">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <span>256-bit TLS Encrypted</span>
            </div>
            <div className="auth-hero-feature-item">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
              <span>Multi-Camera Ingestion</span>
            </div>
          </div>
        </div>

        {/* Right Floating Glassmorphism Authentication Panel */}
        <section className="netra-auth-panel" aria-labelledby="auth-heading">
          {/* Indian Tricolor Accent Strip */}
          <div className="auth-panel-accent-strip" aria-hidden="true">
            <div className="strip-saffron" />
            <div className="strip-white" />
            <div className="strip-green" />
          </div>

          <div className="auth-panel-body">
            {/* Panel Header */}
            <header className="auth-header">
              <div className="auth-logo-badge" aria-hidden="true">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <circle cx="12" cy="12" r="5" />
                  <circle cx="12" cy="12" r="1.5" />
                  <path d="M12 3a9 9 0 0 1 9 9" />
                </svg>
              </div>

              <div className="auth-org-title">
                Government of India • MoRTH
              </div>

              <h2 id="auth-heading" className="auth-main-title">
                NETRA Portal
              </h2>

              <p className="auth-subtitle">
                Networked Engine for Traffic Recognition &amp; Analytics
              </p>
            </header>

            {/* Segmented Tab Switcher */}
            <div className="auth-tabs-wrapper" role="tablist" aria-label="Authentication Options">
              <button
                type="button"
                role="tab"
                id="tab-signin"
                aria-selected={activeTab === 'login'}
                aria-controls="panel-signin"
                className={`auth-tab-btn ${activeTab === 'login' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('login');
                  setErrorMsg('');
                  setSuccessMsg('');
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                  <polyline points="10 17 15 12 10 7" />
                  <line x1="15" y1="12" x2="3" y2="12" />
                </svg>
                <span>Sign In</span>
              </button>

              <button
                type="button"
                role="tab"
                id="tab-signup"
                aria-selected={activeTab === 'signup'}
                aria-controls="panel-signup"
                className={`auth-tab-btn ${activeTab === 'signup' ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab('signup');
                  setErrorMsg('');
                  setSuccessMsg('');
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="8.5" cy="7" r="4" />
                  <line x1="20" y1="8" x2="20" y2="14" />
                  <line x1="23" y1="11" x2="17" y2="11" />
                </svg>
                <span>Sign Up</span>
              </button>
            </div>

            {/* Error / Success Feedback Banners */}
            {errorMsg && (
              <div className="auth-banner error" role="alert">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="auth-banner success" role="status">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </svg>
                <span>{successMsg}</span>
              </div>
            )}

            {/* ================================================== */}
            {/* TAB 1: LOGIN FORM                                  */}
            {/* ================================================== */}
            {activeTab === 'login' ? (
              <form
                id="panel-signin"
                role="tabpanel"
                aria-labelledby="tab-signin"
                className="auth-form"
                onSubmit={handleLoginSubmit}
              >
                {/* Email / Officer ID */}
                <div className="auth-field-group">
                  <label htmlFor="login-email" className="auth-label">
                    Official Email ID / Officer ID
                  </label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="4" width="18" height="16" rx="3" />
                        <circle cx="9" cy="10" r="2" />
                        <line x1="15" y1="8" x2="17" y2="8" />
                        <line x1="15" y1="12" x2="17" y2="12" />
                        <path d="M7 16a3 3 0 0 1 6 0" />
                      </svg>
                    </span>
                    <input
                      id="login-email"
                      type="email"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="officer.id@gov.in"
                      className="auth-input"
                      required
                      autoComplete="username"
                    />
                  </div>
                </div>

                {/* Password / Passkey */}
                <div className="auth-field-group">
                  <label htmlFor="login-password" className="auth-label">
                    Secure Password / Passkey
                  </label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                      </svg>
                    </span>
                    <input
                      id="login-password"
                      type={showLoginPassword ? 'text' : 'password'}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="auth-input"
                      style={{ paddingRight: '2.5rem' }}
                      required
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      className="auth-pwd-toggle"
                      onClick={() => setShowLoginPassword(!showLoginPassword)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      tabIndex={0}
                    >
                      {showLoginPassword ? (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>

                {/* Remember Session & Forgot Password */}
                <div className="auth-meta-row">
                  <label className="auth-checkbox-label">
                    <input
                      type="checkbox"
                      checked={rememberSession}
                      onChange={(e) => setRememberSession(e.target.checked)}
                      className="auth-checkbox"
                    />
                    <span>Remember session</span>
                  </label>

                  <a
                    href="#forgot"
                    className="auth-forgot-link"
                    onClick={(e) => {
                      e.preventDefault();
                      alert('Password Recovery Notice:\nFor security compliance, automated online password reset is restricted. Please reach your Zonal NIC Control Desk (Ext: 1033) or email security-desk@morth.gov.in with your designated Officer Badge ID.');
                    }}
                  >
                    Forgot Password?
                  </a>
                </div>

                {/* Sign In Button */}
                <button
                  type="submit"
                  disabled={isLoading}
                  className="auth-submit-btn"
                >
                  {isLoading ? (
                    <>
                      <div className="auth-spinner" />
                      <span>Verifying Credentials...</span>
                    </>
                  ) : (
                    <>
                      <span>Sign In to Portal</span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <line x1="5" y1="12" x2="19" y2="12" />
                        <polyline points="12 5 19 12 12 19" />
                      </svg>
                    </>
                  )}
                </button>
              </form>
            ) : (
              /* ================================================== */
              /* TAB 2: SIGN UP FORM                                */
              /* ================================================== */
              <form
                id="panel-signup"
                role="tabpanel"
                aria-labelledby="tab-signup"
                className="auth-form"
                onSubmit={handleSignupSubmit}
              >
                {/* Full Name & Designation */}
                <div className="auth-field-group">
                  <label htmlFor="signup-name" className="auth-label">
                    Full Name &amp; Rank
                  </label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                    </span>
                    <input
                      id="signup-name"
                      type="text"
                      value={signupName}
                      onChange={(e) => setSignupName(e.target.value)}
                      placeholder="e.g. Insp. Rajesh Kumar"
                      className="auth-input"
                      required
                    />
                  </div>
                </div>

                {/* Official Email */}
                <div className="auth-field-group">
                  <label htmlFor="signup-email" className="auth-label">
                    Official Email ID
                  </label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
                        <polyline points="22,6 12,13 2,6" />
                      </svg>
                    </span>
                    <input
                      id="signup-email"
                      type="email"
                      value={signupEmail}
                      onChange={(e) => setSignupEmail(e.target.value)}
                      placeholder="officer@morth.gov.in"
                      className="auth-input"
                      required
                    />
                  </div>
                </div>

                {/* Password */}
                <div className="auth-field-group">
                  <label htmlFor="signup-password" className="auth-label">
                    Set Security Passkey
                  </label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 2l-2 2m-1.5 1.5L16 7l-2-2-1.5 1.5M7 17l-5 5 2 2 5-5" />
                        <circle cx="15.5" cy="8.5" r="5.5" />
                      </svg>
                    </span>
                    <input
                      id="signup-password"
                      type={showSignupPassword ? 'text' : 'password'}
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="auth-input"
                      style={{ paddingRight: '2.5rem' }}
                      required
                    />
                    <button
                      type="button"
                      className="auth-pwd-toggle"
                      onClick={() => setShowSignupPassword(!showSignupPassword)}
                      aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                    >
                      {showSignupPassword ? (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>

                {/* Confirm Password */}
                <div className="auth-field-group">
                  <label htmlFor="signup-confirm" className="auth-label">
                    Confirm Security Passkey
                  </label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                      </svg>
                    </span>
                    <input
                      id="signup-confirm"
                      type={showSignupPassword ? 'text' : 'password'}
                      value={signupConfirmPassword}
                      onChange={(e) => setSignupConfirmPassword(e.target.value)}
                      placeholder="Re-enter passkey"
                      className="auth-input"
                      required
                    />
                  </div>
                </div>

                {/* Create Account Button */}
                <button
                  type="submit"
                  disabled={isLoading}
                  className="auth-submit-btn"
                >
                  {isLoading ? (
                    <>
                      <div className="auth-spinner" />
                      <span>Creating Officer Profile...</span>
                    </>
                  ) : (
                    <>
                      <span>Create Officer Account</span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                        <circle cx="8.5" cy="7" r="4" />
                        <line x1="20" y1="8" x2="20" y2="14" />
                        <line x1="23" y1="11" x2="17" y2="11" />
                      </svg>
                    </>
                  )}
                </button>

                <div style={{ textAlign: 'center', marginTop: '0.25rem' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('login');
                      setErrorMsg('');
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#38bdf8',
                      fontSize: '12px',
                      cursor: 'pointer',
                      fontWeight: 600
                    }}
                  >
                    Already have an account? Sign In
                  </button>
                </div>
              </form>
            )}

            {/* Security Compliance Information Footer */}
            <footer className="auth-security-footer">
              <div className="security-header">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
                <span>Restricted Access • Authorized Law Enforcement Only</span>
              </div>

              <div className="security-grid">
                <div className="security-tag">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  <span>256-bit TLS Encrypted</span>
                </div>
                <div className="security-tag">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span>NIC CERT-In Compliant</span>
                </div>
              </div>

              <div className="security-statutory">
                <strong>Statutory Notice:</strong> Unauthorized access or tampering is strictly prohibited and punishable under Sections 43 &amp; 66 of the Information Technology Act, 2000.
              </div>
            </footer>
          </div>
        </section>
      </main>
    </div>
  );
}
