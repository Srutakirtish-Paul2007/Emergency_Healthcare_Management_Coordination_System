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

function formatOsmManeuver(step: {
  name?: string
  distance?: number
  maneuver?: { type?: string; modifier?: string }
}): string | null {
  const type = step.maneuver?.type || ''
  const modifier = step.maneuver?.modifier || ''
  const road = step.name ? ` onto ${step.name}` : ''
  const distM = Math.round(Number(step.distance || 0))
  const distStr = distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${distM} m`

  if (type === 'arrive') return `Arrive at destination (${distStr})`
  if (type === 'depart') return `Head ${modifier || 'straight'}${road} (${distStr})`
  const action = [type.replace(/-/g, ' '), modifier].filter(Boolean).join(' ')
  if (!action) return null
  return `${action.charAt(0).toUpperCase() + action.slice(1)}${road} (${distStr})`
}

/**
 * Fetch road-following driving directions from OSRM with straight-line fallback.
 */
export async function fetchRoadRoute(
  waypoints: LatLngPoint[],
  signal?: AbortSignal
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

  const coordParam = valid.map((p) => `${p.lng},${p.lat}`).join(';')
  const url = `https://router.project-osrm.org/route/v1/driving/${coordParam}?overview=full&geometries=geojson&steps=true`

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
    const meaningfulStep = steps.find((s) => s.maneuver?.type && s.maneuver.type !== 'depart') || steps[0]
    const nextInstruction = meaningfulStep ? formatOsmManeuver(meaningfulStep) : null

    return {
      coordinates,
      distanceKm: route.distance != null ? Number((route.distance / 1000).toFixed(2)) : null,
      durationMin: route.duration != null ? Math.max(1, Math.round(route.duration / 60)) : null,
      nextInstruction,
      isFallback: false,
    }
  } catch {
    const fallbackDistMeters = valid.reduce(
      (acc, pt, idx) => (idx === 0 ? 0 : acc + haversineMeters(valid[idx - 1], pt)),
      0
    )
    return {
      coordinates: valid.map((p) => [p.lat, p.lng]),
      distanceKm: Number((fallbackDistMeters / 1000).toFixed(2)),
      durationMin: Math.max(1, Math.round((fallbackDistMeters / 1000 / 35) * 60)),
      nextInstruction: null,
      isFallback: true,
    }
  }
}

/**
 * Start a jitter-filtered real device GPS watcher using browser Geolocation API.
 * Prevents stationary pin roaming/drifting while preserving smooth movement updates.
 */
export function startRealGpsWatcher(
  initialPoint: LatLngPoint | null,
  onLocation: (sample: GpsWatchSample) => void,
  onError: (message: string) => void
): () => void {
  if (!('geolocation' in navigator)) {
    onError('Geolocation is not supported in this browser.')
    return () => {}
  }

  let lastAccepted: LatLngPoint | null = initialPoint
  let lastAcceptedTime = Date.now()
  let lastAccuracy: number | null = null
  let lastHeading = 0

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const next: LatLngPoint = {
        lat: Number(pos.coords.latitude.toFixed(6)),
        lng: Number(pos.coords.longitude.toFixed(6)),
      }
      const accuracy = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null

      // Reject coarse IP-based jumps (>180m error) once we already have a decent fix
      if (lastAccepted && lastAccuracy != null && lastAccuracy <= 60 && accuracy != null && accuracy > 180) {
        return
      }

      const now = Date.now()
      const movedMeters = lastAccepted ? haversineMeters(lastAccepted, next) : 0
      const rawSpeedMs = Number.isFinite(pos.coords.speed) && (pos.coords.speed ?? -1) >= 0 ? pos.coords.speed! : null

      // Deadband filter: ignore tiny GPS noise (< 5m) when stationary so pin stays fixed
      if (lastAccepted && movedMeters < 5 && (rawSpeedMs == null || rawSpeedMs < 1)) {
        return
      }

      const dtSec = Math.max(1, (now - lastAcceptedTime) / 1000)
      const computedSpeedKmh =
        rawSpeedMs != null
          ? Number(Math.min(200, rawSpeedMs * 3.6).toFixed(1))
          : lastAccepted
          ? Number(Math.min(200, (movedMeters / dtSec) * 3.6).toFixed(1))
          : 0

      let heading = lastHeading
      if (Number.isFinite(pos.coords.heading) && pos.coords.heading != null && (rawSpeedMs == null || rawSpeedMs > 0.5)) {
        heading = pos.coords.heading
      } else if (lastAccepted && movedMeters >= 5) {
        heading = computeBearingDegrees(lastAccepted, next)
      }

      lastAccepted = next
      lastAcceptedTime = now
      lastAccuracy = accuracy
      lastHeading = heading

      onLocation({
        lat: next.lat,
        lng: next.lng,
        speedKmh: computedSpeedKmh,
        heading: Number(heading.toFixed(1)),
        accuracyMeters: accuracy != null ? Math.round(accuracy) : null,
        movedMeters: Math.round(movedMeters),
      })
    },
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

  return () => {
    navigator.geolocation.clearWatch(watchId)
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
