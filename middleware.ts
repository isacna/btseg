import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const RATE_LIMIT = 5
const RATE_LIMIT_WINDOW = 60 * 60 * 1000
const MAX_TRACKED_CLIENTS = 10_000

// Best-effort, per-instance limiter. On serverless each instance keeps its own
// map, so the Vercel Firewall rate-limit rule should be the primary control.
const requestCounts = new Map<string, { count: number; windowStart: number }>()

function getClientIp(request: NextRequest): string | null {
  // On Vercel, x-real-ip / x-forwarded-for are set by the platform edge.
  return (
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    null
  )
}

function json(body: unknown, status: number) {
  return new NextResponse(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function toOrigin(value: string): string | null {
  try {
    return new URL(value.trim()).origin
  } catch {
    return null
  }
}

// NEXT_PUBLIC_APP_URL accepts a comma-separated list, e.g.
// "https://btseg.com.br,https://www.btseg.com.br"
const allowedOrigins = new Set(
  (process.env.NEXT_PUBLIC_APP_URL ?? '')
    .split(',')
    .map(toOrigin)
    .filter((o): o is string => o !== null)
)

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false
  const normalized = toOrigin(origin)
  return normalized !== null && allowedOrigins.has(normalized)
}

export function middleware(request: NextRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (!isAllowedOrigin(request.headers.get('origin'))) {
      return json({ error: 'Invalid origin' }, 403)
    }
  }

  const ip = getClientIp(request)
  if (!ip) {
    return json({ error: 'Bad request' }, 400)
  }

  const now = Date.now()
  for (const [key, value] of requestCounts) {
    if (now - value.windowStart > RATE_LIMIT_WINDOW) requestCounts.delete(key)
  }

  const entry = requestCounts.get(ip)
  if (entry && entry.count >= RATE_LIMIT) {
    return json({ error: 'Too many requests' }, 429)
  }

  if (entry) {
    entry.count += 1
  } else if (requestCounts.size < MAX_TRACKED_CLIENTS) {
    requestCounts.set(ip, { count: 1, windowStart: now })
  }

  return NextResponse.next()
}

export const config = {
  matcher: '/api/:path*',
}
