import React, { useEffect, useState } from 'react';
import './IntroScreen.css';

/**
 * Screen 1: Animated NETRA Introduction
 * 
 * Cinematic 3.8s intro sequence:
 * 1. Dark city backdrop with moving vehicle light trails & cyan glow.
 * 2. High-tech revelation of "NETRA" with glow & scale.
 * 3. Expansion of full name: "Networked Engine for Traffic Recognition & Analytics".
 * 4. Automatic smooth transition to Screen 2 (Login/Sign Up).
 * 
 * Session-aware: Remembers session so it only plays on fresh application entry.
 * Respects user's reduced-motion preference.
 */
export default function IntroScreen({ onComplete }) {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    // Check if user prefers reduced motion
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      onComplete();
      return;
    }

    // Begin fade out after 3.8 seconds, complete by 4.2 seconds
    const fadeTimer = setTimeout(() => {
      setFadingOut(true);
    }, 3800);

    const endTimer = setTimeout(() => {
      onComplete();
    }, 4200);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(endTimer);
    };
  }, [onComplete]);

  const handleSkip = () => {
    setFadingOut(true);
    setTimeout(() => {
      onComplete();
    }, 200);
  };

  return (
    <aside
      className="netra-intro-container"
      role="region"
      aria-label="NETRA Introduction"
      style={{
        opacity: fadingOut ? 0 : 1,
        transition: 'opacity 0.4s ease-out',
        pointerEvents: fadingOut ? 'none' : 'auto'
      }}
    >
      {/* Cinematic Night City with Perspective Roads */}
      <div className="netra-intro-bg" />

      {/* Atmospheric Horizon Gradient */}
      <div className="netra-intro-grid" />

      {/* Futuristic Moving Light Trails */}
      <div className="netra-intro-light-trails" aria-hidden="true">
        <div className="intro-light-beam" />
        <div className="intro-light-beam" />
        <div className="intro-light-beam" />
        <div className="intro-light-beam" />
        <div className="intro-light-beam" />
      </div>

      {/* Ambient Pulsing Glow */}
      <div className="netra-intro-glow" aria-hidden="true" />

      {/* Skip Button for immediate accessibility */}
      <button
        type="button"
        className="netra-intro-skip"
        onClick={handleSkip}
        aria-label="Skip Introduction"
      >
        <span>Skip Intro</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>

      {/* Hero Content */}
      <div className="netra-intro-content">
        <div className="netra-intro-badge">
          <span className="badge-dot" />
          <span>Government of India • MoRTH Smart Mobility</span>
        </div>

        <h1 className="netra-intro-title">
          NETRA
        </h1>

        <div className="netra-intro-divider" />

        <p className="netra-intro-subtitle">
          Networked Engine for Traffic Recognition &amp; Analytics
        </p>
      </div>

      {/* Animated Bottom Timeline Progress */}
      <div className="netra-intro-progress" aria-hidden="true" />
    </aside>
  );
}
