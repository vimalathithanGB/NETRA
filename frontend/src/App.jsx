import React, { useState, useEffect } from 'react';
import AppHeader from './components/AppHeader';
import Sidebar from './components/Sidebar';
import Footer from './components/Footer';
import Modals from './components/Modals';
import IntroScreen from './components/IntroScreen';

// Approved Active Modules
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import CamerasPage from './pages/CamerasPage';
import AnprPage from './pages/AnprPage';
import TrackingPage from './pages/TrackingPage';
import LiveVideoTestingPage from './pages/LiveVideoTestingPage';
import { ErrorBoundary } from './components/ErrorBoundary';

const VALID_ROUTES = [
  '/intro',
  '/login',
  '/dashboard',
  '/cameras',
  '/anpr',
  '/tracking',
  '/video-testing',
  '/live-video-testing'
];

/**
 * Detects whether the current page load was initiated via browser reload/refresh (F5, Ctrl+R, reload button)
 * versus a brand new visit (typing the URL, opening a new tab, or reopening after leaving).
 */
const checkIsPageRefresh = () => {
  try {
    // 1. Check transient flag set in beforeunload event
    const wasRefreshing = sessionStorage.getItem('netra_page_refreshing');
    if (wasRefreshing === 'true') {
      sessionStorage.removeItem('netra_page_refreshing');
      return true;
    }

    // 2. PerformanceNavigationTiming API (Standard in modern browsers)
    const navEntries = performance.getEntriesByType('navigation');
    if (navEntries && navEntries.length > 0) {
      const type = navEntries[0].type;
      if (type === 'reload') {
        return true;
      }
      if (type === 'navigate') {
        return false;
      }
    }

    // 3. Fallback for legacy browser implementations
    if (window.performance && window.performance.navigation) {
      if (window.performance.navigation.type === 1) { // TYPE_RELOAD
        return true;
      }
      if (window.performance.navigation.type === 0) { // TYPE_NAVIGATE
        return false;
      }
    }
  } catch (e) {
    // Graceful fallback
  }
  return false;
};

export default function App() {
  // Determine if this load is a browser refresh (F5/Ctrl+R) or a new website visit
  const isRefresh = checkIsPageRefresh();

  // Retrieve persisted officer session if available or return null for login requirement
  const getInitialOfficer = () => {
    try {
      const stored = sessionStorage.getItem('netra_officer_session') || localStorage.getItem('netra_remember_officer');
      if (stored) {
        return JSON.parse(stored);
      }
      return null;
    } catch {
      return null;
    }
  };

  const initialOfficer = getInitialOfficer();
  const [currentOfficer, setCurrentOfficer] = useState(initialOfficer);

  // Intro Screen state - show on explicit /intro route or first fresh visit
  const [showIntro, setShowIntro] = useState(() => {
    try {
      const path = window.location.pathname;
      if (path === '/intro') return true;
      const seen = sessionStorage.getItem('netra_intro_shown');
      return !isRefresh && !seen;
    } catch {
      return false;
    }
  });

  // Determine initial route
  const getInitialRoute = () => {
    const path = window.location.pathname;

    const spaRedirect = sessionStorage.getItem('netra_spa_redirect');
    if (spaRedirect && VALID_ROUTES.includes(spaRedirect)) {
      sessionStorage.removeItem('netra_spa_redirect');
      return spaRedirect;
    }

    if (VALID_ROUTES.includes(path)) {
      return path;
    }

    return initialOfficer ? '/dashboard' : '/login';
  };

  const [currentRoute, setCurrentRoute] = useState(getInitialRoute());
  const [language, setLanguage] = useState('en'); // 'en' or 'hi'
  const [fontScale, setFontScale] = useState('md'); // 'sm', 'md', 'lg'
  const [highContrast, setHighContrast] = useState(false);
  const [activeModal, setActiveModal] = useState(null); // 'advisory' | 'override' | 'compliance' | null
  const [notification, setNotification] = useState(null);

  // Synchronize browser history and route changes
  const navigate = (newRoute) => {
    const target = newRoute.startsWith('/') ? newRoute : `/${newRoute}`;
    const destination = VALID_ROUTES.includes(target) ? target : '/dashboard';
    setCurrentRoute(destination);
    if (window.location.pathname !== destination) {
      window.history.pushState({}, '', destination);
    }
  };

  // Set transient beforeunload marker to detect browser refresh (F5 / Ctrl+R)
  useEffect(() => {
    const handleBeforeUnload = () => {
      try {
        sessionStorage.setItem('netra_page_refreshing', 'true');
      } catch (e) {}
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // Protect routes: Redirect unauthenticated requests to /login (allow /intro for previewing animation)
  useEffect(() => {
    if (!currentOfficer && currentRoute !== '/login' && currentRoute !== '/intro') {
      navigate('/login');
    }
  }, [currentOfficer, currentRoute]);

  // Normalize initial browser URL if visiting root / or unmapped route
  useEffect(() => {
    const path = window.location.pathname;
    if (path === '/' || !VALID_ROUTES.includes(path)) {
      const dest = currentOfficer ? '/dashboard' : '/login';
      window.history.replaceState({}, '', dest);
    }
  }, [currentOfficer]);

  // Listen for browser back/forward buttons, disallowing removed routes
  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      if (VALID_ROUTES.includes(path)) {
        if (!currentOfficer && path !== '/login') {
          setCurrentRoute('/login');
          window.history.replaceState({}, '', '/login');
        } else {
          setCurrentRoute(path);
        }
      } else {
        const fallback = currentOfficer ? '/dashboard' : '/login';
        setCurrentRoute(fallback);
        window.history.replaceState({}, '', fallback);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentOfficer]);

  const showNotification = (msg) => {
    setNotification(msg);
    setTimeout(() => {
      setNotification(null);
    }, 4500);
  };

  const handleLoginSuccess = (officer) => {
    sessionStorage.setItem('netra_officer_session', JSON.stringify(officer));
    setCurrentOfficer(officer);
    navigate('/dashboard');
    showNotification(`Welcome back, ${officer.name}. Session authenticated.`);
  };

  const handleLogout = () => {
    sessionStorage.removeItem('netra_officer_session');
    localStorage.removeItem('netra_remember_officer');
    setCurrentOfficer(null);
    navigate('/login');
    showNotification('Officer signed out. Portal locked.');
  };

  // Contrast mode syncing
  useEffect(() => {
    if (highContrast) {
      document.documentElement.setAttribute('data-contrast', 'high');
    } else {
      document.documentElement.removeAttribute('data-contrast');
    }
  }, [highContrast]);

  const isLoginPage = currentRoute === '/login';

  return (
    <div
      className={`font-scale-${fontScale}`}
      style={{
        height: '100vh',
        backgroundColor: '#071426',
        color: '#EAF2FF',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
    >
      {/* Toast Notification Alert Banner */}
      {notification && (
        <div style={{
          position: 'fixed',
          top: '20px',
          right: '20px',
          zIndex: 9999,
          backgroundColor: '#001e40',
          color: '#ffffff',
          padding: '10px 16px',
          borderRadius: '6px',
          boxShadow: '0 8px 24px rgba(0, 30, 60, 0.35)',
          border: '1px solid rgba(56, 189, 248, 0.5)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          fontSize: '12.5px',
          fontWeight: 600,
          animation: 'fadeIn 0.2s ease-out',
          maxWidth: '450px'
        }}>
          <span className="material-symbols-outlined" style={{ fontSize: '18px', color: '#38bdf8' }}>info</span>
          <span>{notification}</span>
        </div>
      )}

      {/* ================================================== */}
      {/* SCREEN 1: ANIMATED PROJECT INTRO (NEW VISITS ONLY) */}
      {/* ================================================== */}
      {showIntro && (
        <IntroScreen onComplete={() => {
          try {
            sessionStorage.setItem('netra_intro_shown', 'true');
          } catch (e) {}
          setShowIntro(false);
          if (currentRoute === '/intro') {
            navigate(currentOfficer ? '/dashboard' : '/login');
          }
        }} />
      )}

      {/* ================================================== */}
      {/* SCREEN 2: INTERACTIVE LOGIN / SIGN UP PAGE         */}
      {/* ================================================== */}
      {isLoginPage ? (
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', height: '100vh', overflowY: 'auto' }}>
          <main style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
            <LoginPage
              onLoginSuccess={handleLoginSuccess}
            />
          </main>
        </div>
      ) : (
        /* ================================================== */
        /* SCREEN 3: MAIN NETRA DASHBOARD & FEATURE MODULES   */
        /* ================================================== */
        <div style={{ display: 'flex', height: '100vh', width: '100%', overflow: 'hidden' }}>
          {/* Left Vertical Sidebar — Fixed to left, full height, does not scroll with page content */}
          <Sidebar
            currentRoute={currentRoute}
            setRoute={navigate}
            currentOfficer={currentOfficer}
            onLogout={handleLogout}
            onReplayIntro={() => setShowIntro(true)}
          />

          {/* Right Main Area — Dedicated vertical scrolling container */}
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            flexGrow: 1,
            height: '100%',
            minWidth: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            backgroundColor: '#071426'
          }}>
            {/* Top Compact Government Header above main content */}
            <AppHeader
              language={language}
              setLanguage={setLanguage}
              fontScale={fontScale}
              setFontScale={setFontScale}
              highContrast={highContrast}
              setHighContrast={setHighContrast}
              currentOfficer={currentOfficer}
              onLogout={handleLogout}
              onReplayIntro={() => setShowIntro(true)}
            />

            {/* Main Content Area rendering ONLY the approved modules */}
            <main
              style={{
                flex: currentRoute === '/tracking' ? '1 1 0' : '1 0 auto',
                minHeight: currentRoute === '/tracking' ? 0 : 'auto',
                backgroundColor: 'transparent',
                display: 'flex',
                flexDirection: 'column',
                overflow: currentRoute === '/tracking' ? 'hidden' : 'visible'
              }}
            >
              {(currentRoute === '/dashboard' || currentRoute === '/') && (
                <ErrorBoundary>
                  <DashboardPage
                    onOpenModal={setActiveModal}
                    onAddNotification={showNotification}
                    setRoute={navigate}
                  />
                </ErrorBoundary>
              )}

              {currentRoute === '/cameras' && (
                <CamerasPage />
              )}

              {currentRoute === '/anpr' && (
                <AnprPage />
              )}

              {currentRoute === '/tracking' && (
                <ErrorBoundary>
                  <TrackingPage />
                </ErrorBoundary>
              )}

              {(currentRoute === '/video-testing' || currentRoute === '/live-video-testing') && (
                <LiveVideoTestingPage setRoute={navigate} />
              )}
            </main>

            {/* Government Footer — Hidden on full-screen vehicle tracking dashboard */}
            {currentRoute !== '/tracking' && (
              <div style={{ flexShrink: 0, width: '100%' }}>
                <Footer />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive Command Toolbar Modals */}
      <Modals
        activeModal={activeModal}
        closeModal={() => setActiveModal(null)}
        onAddNotification={showNotification}
      />
    </div>
  );
}
