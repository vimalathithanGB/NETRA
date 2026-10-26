import React, { useEffect, useState, useRef } from 'react';
import './IntroScreen.css';

/**
 * Screen 1: Animated NETRA Introduction
 */
export default function IntroScreen({ onComplete }) {
  const [fadingOut, setFadingOut] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      onCompleteRef.current?.();
      return;
    }

    const fadeTimer = setTimeout(() => {
      setFadingOut(true);
    }, 2500);

    const endTimer = setTimeout(() => {
      onCompleteRef.current?.();
    }, 2900);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(endTimer);
    };
  }, []);

  const handleSkip = () => {
    setFadingOut(true);
    onCompleteRef.current?.();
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
