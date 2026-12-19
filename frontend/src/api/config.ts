// Environment-driven frontend configuration.
// No secrets, database URLs, or credentials belong in browser code.

const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ''

/**
 * Base URL for backend API requests.
 * Empty string uses the current origin (Vite dev proxy in local development).
 */
export const API_BASE_URL = rawBase.trim().replace(/\/+$/, '')

/**
 * Explicit opt-in demo mode. Defaults to false.
 * API failures must NEVER activate demo mode automatically.
 */
export const DEMO_MODE = String(import.meta.env.VITE_DEMO_MODE ?? '').toLowerCase() === 'true'

/** Known API caps matching backend router defaults / queries. */
export const API_LIMITS = {
  overviewVehicles: 50,
  overviewPlates: 50,
  investigateVehicles: 50,
  investigatePlates: 100,
  videoMaxSizeMb: 150,
} as const

