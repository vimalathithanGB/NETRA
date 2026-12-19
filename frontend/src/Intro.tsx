import { useEffect, useRef, useState } from 'react'

export const INTRO_SESSION_KEY = 'netra.intro.played'
export const INTRO_DURATION_MS = 1800

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Play once per browser-tab session; never with reduced motion. */
export function shouldPlayIntro() {
  try {
    return !sessionStorage.getItem(INTRO_SESSION_KEY) && !prefersReducedMotion()
  } catch {
    return false
  }
}
export const introAllowed = () => !prefersReducedMotion()
const markPlayed = () => {
  try {
    sessionStorage.setItem(INTRO_SESSION_KEY, '1')
  } catch {
    /* storage unavailable */
  }
}

/**
 * Opening sequence — 1800ms
 *   0–150      layer fades in
 *   150–900    NETRA revealed by a right-to-left clip mask; letters drift 28px right→left and settle
 *   700–1050   "Traffic Intelligence" fades in
 *   1050–1350  hold
 *   1350–1800  layer fades out while the app fades in rising ≤8px (.animate-shell-in)
 * Unmounts on completion so nothing remains above the app. All timers are cleaned up on unmount.
 */
export default function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false)
  const done = useRef(false)
  const skipTimerRef = useRef<number | null>(null)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  const skipRef = useRef<HTMLButtonElement>(null)

  const finish = (skipped: boolean) => {
    if (done.current) return
    done.current = true
    markPlayed()
    if (skipped) {
      setLeaving(true)
      skipTimerRef.current = window.setTimeout(() => onDoneRef.current(), 180)
    } else {
      onDoneRef.current()
    }
  }

  useEffect(() => {
    markPlayed()
    const t = window.setTimeout(() => finish(false), INTRO_DURATION_MS)
    const onKey = (e: KeyboardEvent) => {
      if (['Escape', 'Enter', ' '].includes(e.key)) {
        e.preventDefault()
        finish(true)
      }
    }
    window.addEventListener('keydown', onKey)
    skipRef.current?.focus({ preventScroll: true })
    return () => {
      window.clearTimeout(t)
      if (skipTimerRef.current != null) {
        window.clearTimeout(skipTimerRef.current)
        skipTimerRef.current = null
      }
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div
      className={`intro-layer fixed inset-0 z-[100] flex items-center justify-center bg-canvas ${leaving ? 'is-leaving' : ''}`}
      aria-label="NETRA introduction"
    >
      <div className="flex flex-col items-center">
        <p
          className="intro-wordmark font-serif text-[clamp(3.5rem,9vw,7.5rem)] leading-none font-medium tracking-[0.14em] text-ink"
          style={{ paddingLeft: '0.14em' }}
        >
          NETRA
        </p>
        <p className="intro-tagline mt-5 text-[15px] tracking-[0.06em] text-muted">Traffic Intelligence</p>
      </div>
      <button
        ref={skipRef}
        type="button"
        onClick={() => finish(true)}
        className="absolute right-6 bottom-6 inline-flex items-center gap-2 rounded-[6px] border border-line bg-surface px-3 py-1.5 text-sm font-medium text-ink hover:bg-subtle"
      >
        Skip intro <kbd className="font-sans text-xs text-muted">Esc</kbd>
      </button>
    </div>
  )
}
