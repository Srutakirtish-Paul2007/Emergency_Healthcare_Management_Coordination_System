import L from 'leaflet'

export type LatLngPoint = {
  lat: number
  lng: number
}

export type RoadRouteResult = {
  coordinates: [number, number][]
  distanceKm: number | null
  durationMin: number | null
  nextInstruction: string | null
  isFallback: boolean
}

export type GpsWatchSample = {
  lat: number
  lng: number
  speedKmh: number
  heading: number
  accuracyMeters: number | null
  movedMeters: number
}

export type GpsFilterState = {
  lastPoint: LatLngPoint | null
  lastTimeMs: number
  lastAccuracy: number | null
  lastHeading: number
}

/**
 * Evaluate a raw browser GeolocationPosition against previous accepted state.
 * Scales movement threshold by reported GPS accuracy so stationary laptops/Wi-Fi
 * triangulation noise never causes fake movement or spinning heading arrows.
 */
export function evaluateGpsPosition(
  state: GpsFilterState,
  coords: GeolocationCoordinates,
  nowMs = Date.now()
): { accepted: true; sample: GpsWatchSample; nextState: GpsFilterState } | { accepted: false } {
  const next: LatLngPoint = {
    lat: Number(coords.latitude.toFixed(6)),
    lng: Number(coords.longitude.toFixed(6)),
  }
  const accuracy = Number.isFinite(coords.accuracy) ? coords.accuracy : null

  // Reject coarse IP/Wi-Fi spikes (>150m error) once we already have a decent fix
  if (state.lastPoint && state.lastAccuracy != null && state.lastAccuracy <= 60 && accuracy != null && accuracy > 150) {
    return { accepted: false }
  }

  const movedMeters = state.lastPoint ? haversineMeters(state.lastPoint, next) : 0
  const rawSpeedMs = Number.isFinite(coords.speed) && (coords.speed ?? -1) >= 0 ? coords.speed! : null

  // Scale deadband with reported accuracy: phone GPS (~5-15m acc) => 5-6m; laptop Wi-Fi (~50-100m acc) => 32-65m
  const minMoveMeters =
    accuracy == null
      ? 8
      : accuracy <= 20
      ? Math.max(5, accuracy * 0.4)
      : Math.max(15, accuracy * 0.65)

  const actuallyMovingBySensor = rawSpeedMs != null && rawSpeedMs >= 1.2 && (accuracy == null || accuracy <= 35)
  if (state.lastPoint && movedMeters < minMoveMeters && !actuallyMovingBySensor) {
    return { accepted: false }
  }

  const dtSec = Math.max(1, (nowMs - state.lastTimeMs) / 1000)
  const computedSpeedKmh =
    rawSpeedMs != null
      ? Number(Math.min(200, rawSpeedMs * 3.6).toFixed(1))
      : state.lastPoint && movedMeters >= minMoveMeters
      ? Number(Math.min(200, (movedMeters / dtSec) * 3.6).toFixed(1))
      : 0

  // Only update heading on confident real movement (prevents idle cursor spinning)
  const minHeadingMoveMeters = Math.max(12, (accuracy ?? 15) * 0.75)
  let heading = state.lastHeading
  if (
    Number.isFinite(coords.heading) &&
    coords.heading != null &&
    rawSpeedMs != null &&
    rawSpeedMs >= 1.2 &&
    (accuracy == null || accuracy <= 35)
  ) {
    heading = coords.heading
  } else if (state.lastPoint && movedMeters >= minHeadingMoveMeters) {
    heading = computeBearingDegrees(state.lastPoint, next)
  }

  const roundedHeading = Number(heading.toFixed(1))
  const sample: GpsWatchSample = {
    lat: next.lat,
    lng: next.lng,
    speedKmh: computedSpeedKmh,
    heading: roundedHeading,
    accuracyMeters: accuracy != null ? Math.round(accuracy) : null,
    movedMeters: Math.round(movedMeters),
  }

  return {
    accepted: true,
    sample,
    nextState: {
      lastPoint: next,
      lastTimeMs: nowMs,
      lastAccuracy: accuracy,
      lastHeading: roundedHeading,
    },
  }
}

/**
 * Great-circle distance in meters between two coordinates.
 */
export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6371000
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const sinDLat = Math.sin(dLat / 2)
  const sinDLng = Math.sin(dLng / 2)
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

/**
 * Compute compass bearing in degrees [0, 360) from `from` to `to`.
 */
export function computeBearingDegrees(from: LatLngPoint, to: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI
  const lat1 = toRad(from.lat)
  const lat2 = toRad(to.lat)
  const dLng = toRad(to.lng - from.lng)

  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

/**
 * Shared static pin marker icon for pickup and hospital points.
 */
export function createPinIcon(color: string, label: string): L.DivIcon {
  const safeLabel = label.replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return L.divIcon({
    className: 'carebridge-map-pin',
    html: `<div style="background:${color};color:#fff;font-weight:800;font-size:12px;padding:5px 10px;border-radius:999px;border:2px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,0.28);white-space:nowrap;display:inline-flex;align-items:center;gap:4px;">${safeLabel}</div>`,
    iconSize: [120, 30],
    iconAnchor: [60, 15],
  })
}

/**
 * Directional ambulance marker icon with rotated heading arrow.
 */
export function createVehicleDirectionIcon(label: string, headingDeg = 0, color = '#dc2626'): L.DivIcon {
  const safeLabel = label.replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const rot = Number.isFinite(headingDeg) ? Math.round(headingDeg) : 0
  return L.divIcon({
    className: 'carebridge-vehicle-pin',
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
        <div style="width:34px;height:34px;border-radius:999px;background:${color};border:2.5px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;">
          <svg width="18" height="18" viewBox="0 0 24 24" style="transform:rotate(${rot}deg);transition:transform 0.35s ease;" fill="none">
            <path d="M12 2L19 20L12 16L5 20L12 2Z" fill="#ffffff" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/>
          </svg>
        </div>
        <div style="margin-top:3px;background:#0f172a;color:#fff;font-weight:700;font-size:11px;padding:2px 7px;border-radius:999px;border:1.5px solid #fff;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.25);">
          ${safeLabel}
        </div>
      </div>
    `,
    iconSize: [120, 56],
    iconAnchor: [60, 17],
  })
}

function formatDistance(meters: number): string {
  const m = Math.max(0, Math.round(meters))
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`
}

function formatOsmAction(step: {
  name?: string
  maneuver?: { type?: string; modifier?: string }
}): string {
  const type = step.maneuver?.type || ''
  const modifier = step.maneuver?.modifier || ''
  const road = step.name ? ` onto ${step.name}` : ''

  if (type === 'arrive') return 'arrive at destination'
  if (type === 'depart') return `continue straight${step.name ? ` on ${step.name}` : ''}`
  const action = [type.replace(/-/g, ' '), modifier].filter(Boolean).join(' ')
  return `${action || 'continue'}${road}`
}

function buildNextInstruction(
  totalDistanceMeters: number,
  steps: Array<{
    name?: string
    distance?: number
    maneuver?: { type?: string; modifier?: string }
  }>
): string | null {
  if (totalDistanceMeters <= 30) {
    return `Destination reached (${formatDistance(totalDistanceMeters)})`
  }
  if (!steps.length) return null

  const first = steps[0]
  const second = steps[1]
  const firstDist = Number(first.distance || 0)

  // If driver still has > 20m straight on their current street (e.g., 60m straight ahead),
  // guide them straight on the current street first instead of jumping prematurely to a final turn.
  if (first.maneuver?.type === 'depart' && firstDist > 20) {
    const roadLabel = first.name ? ` on ${first.name}` : ''
    if (!second || second.maneuver?.type === 'arrive') {
      return `Continue straight${roadLabel} (${formatDistance(firstDist)})`
    }
    const nextAction = formatOsmAction(second)
    return `Continue straight${roadLabel} for ${formatDistance(firstDist)}, then ${nextAction}`
  }

  const active = second || first
  const activeDist = Number(active.distance || totalDistanceMeters)
  const text = formatOsmAction(active)
  return `${text.charAt(0).toUpperCase() + text.slice(1)} (${formatDistance(activeDist)})`
}

/**
 * Fetch road-following driving directions from OSRM with straight-line fallback.
 */
export async function fetchRoadRoute(
  waypoints: LatLngPoint[],
  signal?: AbortSignal,
  originHeadingDeg?: number | null
): Promise<RoadRouteResult> {
  const valid = waypoints.filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0)
  )
  if (valid.length < 2) {
    return {
      coordinates: valid.map((p) => [p.lat, p.lng]),
      distanceKm: null,
      durationMin: null,
      nextInstruction: null,
      isFallback: true,
    }
  }

  const directDistMeters = valid.reduce(
    (acc, pt, idx) => (idx === 0 ? 0 : acc + haversineMeters(valid[idx - 1], pt)),
    0
  )

  // Within 45m straight-line distance, direct path avoids OSRM side-street snapping quirks
  if (valid.length === 2 && directDistMeters <= 45) {
    return {
      coordinates: valid.map((p) => [p.lat, p.lng]),
      distanceKm: Number((directDistMeters / 1000).toFixed(2)),
      durationMin: 1,
      nextInstruction:
        directDistMeters <= 20
          ? `Destination is right here (${formatDistance(directDistMeters)})`
          : `Continue straight ahead (${formatDistance(directDistMeters)})`,
      isFallback: false,
    }
  }

  const coordParam = valid.map((p) => `${p.lng},${p.lat}`).join(';')
  const bearingParam =
    originHeadingDeg != null && Number.isFinite(originHeadingDeg)
      ? `&bearings=${Math.round(((originHeadingDeg % 360) + 360) % 360)},45${';'.repeat(valid.length - 1)}`
      : ''
  const url = `https://router.project-osrm.org/route/v1/driving/${coordParam}?overview=full&geometries=geojson&steps=true${bearingParam}`

  try {
    const res = await fetch(url, { signal })
    if (!res.ok) throw new Error(`OSRM ${res.status}`)
    const data = (await res.json()) as {
      code?: string
      routes?: Array<{
        distance?: number
        duration?: number
        geometry?: { coordinates?: Array<[number, number]> }
        legs?: Array<{
          steps?: Array<{
            name?: string
            distance?: number
            maneuver?: { type?: string; modifier?: string }
          }>
        }>
      }>
    }

    const route = data.routes?.[0]
    const rawCoords = route?.geometry?.coordinates
    if (data.code !== 'Ok' || !rawCoords || rawCoords.length < 2) {
      throw new Error('No OSRM route geometry')
    }

    const coordinates: [number, number][] = rawCoords.map(([lng, lat]) => [lat, lng])
    const steps = route.legs?.[0]?.steps || []
    const totalDist = Number(route.distance ?? directDistMeters)
    const nextInstruction = buildNextInstruction(totalDist, steps)

    return {
      coordinates,
      distanceKm: route.distance != null ? Number((route.distance / 1000).toFixed(2)) : null,
      durationMin: route.duration != null ? Math.max(1, Math.round(route.duration / 60)) : null,
      nextInstruction,
      isFallback: false,
    }
  } catch {
    return {
      coordinates: valid.map((p) => [p.lat, p.lng]),
      distanceKm: Number((directDistMeters / 1000).toFixed(2)),
      durationMin: Math.max(1, Math.round((directDistMeters / 1000 / 35) * 60)),
      nextInstruction: null,
      isFallback: true,
    }
  }
}

/**
 * Start a jitter-filtered real device GPS watcher using browser Geolocation API.
 * Prevents stationary pin roaming/drifting and idle heading spinning.
 */
export function startRealGpsWatcher(
  initialPoint: LatLngPoint | null,
  onLocation: (sample: GpsWatchSample) => void,
  onError: (message: string) => void,
  pollIntervalMs = 2000
): () => void {
  if (!('geolocation' in navigator)) {
    onError('Geolocation is not supported in this browser.')
    return () => {}
  }

  let filterState: GpsFilterState = {
    lastPoint: initialPoint,
    lastTimeMs: Date.now(),
    lastAccuracy: null,
    lastHeading: 0,
  }

  const handleCoords = (coords: GeolocationCoordinates) => {
    const result = evaluateGpsPosition(filterState, coords)
    if (!result.accepted) return
    filterState = result.nextState
    onLocation(result.sample)
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => handleCoords(pos.coords),
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        onError('Location permission denied. Please allow GPS access in your browser.')
      } else if (err.code === err.TIMEOUT) {
        onError('Waiting for stronger GPS signal...')
      } else {
        onError('Unable to read live GPS position.')
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 12000,
    }
  )

  const pollTimer =
    pollIntervalMs > 0
      ? window.setInterval(() => {
          navigator.geolocation.getCurrentPosition(
            (pos) => handleCoords(pos.coords),
            () => {},
            {
              enableHighAccuracy: true,
              maximumAge: 0,
              timeout: Math.max(1200, pollIntervalMs - 200),
            }
          )
        }, pollIntervalMs)
      : null

  return () => {
    navigator.geolocation.clearWatch(watchId)
    if (pollTimer != null) {
      window.clearInterval(pollTimer)
    }
  }
}

export function buildGoogleMapsDirectionsUrl(destLat: number, destLng: number, origin?: LatLngPoint | null): string {
  const params = new URLSearchParams({
    api: '1',
    destination: `${destLat},${destLng}`,
    travelmode: 'driving',
  })
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lng)) {
    params.set('origin', `${origin.lat},${origin.lng}`)
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`
}
