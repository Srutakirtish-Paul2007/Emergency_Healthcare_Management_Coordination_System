import { useCallback, useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiCompass,
  FiHome,
  FiMapPin,
  FiPause,
  FiPhoneCall,
  FiPlay,
  FiRefreshCw,
  FiTruck,
  FiXCircle,
} from 'react-icons/fi'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'

type TripDetailResponse = {
  booking: {
    id: number
    patient_name: string
    contact_phone: string
    emergency_type: string
    symptoms?: string | null
    pickup_address: string
    pickup_lat?: string | number | null
    pickup_lng?: string | number | null
    hospital_id: number
    ambulance_id?: number | null
    bed_type: string
    status: string
    pickup_otp?: string | null
  }
  hospital: {
    hospital_name: string
    address: string
    phone_no: string
    latitude: string | number
    longitude: string | number
  } | null
  latestGps: {
    lat: number
    lng: number
  } | null
}

function pinIcon(color: string, text: string) {
  return L.divIcon({
    className: 'carebridge-map-pin',
    html: `<div style="background:${color};color:#fff;font-weight:800;font-size:12px;padding:5px 10px;border-radius:999px;border:2px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.28);white-space:nowrap;">${text}</div>`,
    iconSize: [100, 30],
    iconAnchor: [50, 15],
  })
}

export function DriverTripDetailPage() {
  const { bookingId } = useParams<{ bookingId: string }>()
  const navigate = useNavigate()

  const [trip, setTrip] = useState<TripDetailResponse | null>(null)
  const [driverPos, setDriverPos] = useState<{ lat: number; lng: number } | null>(null)
  const [isGpsRunning, setIsGpsRunning] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const driverMarkerRef = useRef<L.Marker | null>(null)
  const gpsTimerRef = useRef<number | null>(null)

  const loadTrip = useCallback(async () => {
    if (!bookingId) return
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.get<TripDetailResponse>(`/api/eme_book/bookings/${bookingId}`, { headers })
      setError('')
      setTrip(data)
      if (data.latestGps) {
        setDriverPos({ lat: data.latestGps.lat, lng: data.latestGps.lng })
      }
    } catch (err) {
      setError(getApiError(err))
    }
  }, [bookingId])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadTrip()
    }, 0)
    return () => window.clearTimeout(id)
  }, [loadTrip])

  useEffect(() => {
    if (!mapContainerRef.current || !trip) return
    const pLat = Number(trip.booking.pickup_lat ?? 23.525)
    const pLng = Number(trip.booking.pickup_lng ?? 87.318)
    const hLat = Number(trip.hospital?.latitude ?? 23.5204)
    const hLng = Number(trip.hospital?.longitude ?? 87.3119)
    const dLat = driverPos?.lat ?? pLat
    const dLng = driverPos?.lng ?? pLng

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([dLat, dLng], 13)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)
      L.marker([pLat, pLng], { icon: pinIcon('#d97706', 'Pickup') }).addTo(map)
      L.marker([hLat, hLng], { icon: pinIcon('#087f82', trip.hospital?.hospital_name || 'Hospital') }).addTo(map)
      driverMarkerRef.current = L.marker([dLat, dLng], { icon: pinIcon('#dc2626', 'You (Ambulance)') }).addTo(map)
      L.polyline([[dLat, dLng], [pLat, pLng], [hLat, hLng]], { color: '#087f82', dashArray: '6 6' }).addTo(map)
      map.fitBounds(L.latLngBounds([[pLat, pLng], [hLat, hLng], [dLat, dLng]]).pad(0.25))
      mapRef.current = map
    } else if (driverMarkerRef.current) {
      driverMarkerRef.current.setLatLng([dLat, dLng])
    }
  }, [trip, driverPos])

  useEffect(() => {
    return () => {
      if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current)
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
  }, [])

  const startOrSimulateGps = async () => {
    if (!bookingId || !trip) return
    if (isGpsRunning) {
      if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current)
      gpsTimerRef.current = null
      setIsGpsRunning(false)
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/drv_dispatch/trips/${bookingId}/stop-gps`, {}, { headers }).catch(() => {})
      setNotice('GPS sharing paused')
      return
    }

    setError('')
    setIsUpdating(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.post<{ ambulanceId: number; gpsIntervalMs: number }>(
        `/api/drv_dispatch/trips/${bookingId}/start-gps`,
        {},
        { headers }
      )
      setIsGpsRunning(true)
      setNotice('Live GPS broadcasting active')
      await loadTrip()

      let step = 0
      const startLat = driverPos?.lat ?? Number(trip.booking.pickup_lat ?? 23.516)
      const startLng = driverPos?.lng ?? Number(trip.booking.pickup_lng ?? 87.306)
      const destLat = Number(trip.hospital?.latitude ?? 23.5204)
      const destLng = Number(trip.hospital?.longitude ?? 87.3119)

      const sendPing = async () => {
        step = (step + 1) % 12
        const frac = step / 11
        const lat = Number((startLat + (destLat - startLat) * frac).toFixed(6))
        const lng = Number((startLng + (destLng - startLng) * frac).toFixed(6))
        setDriverPos({ lat, lng })
        await api
          .post(
            '/api/amb_gps/location',
            { ambulanceId: data.ambulanceId, bookingId: Number(bookingId), lat, lng, speed: 44, heading: 75 },
            { headers }
          )
          .catch(() => {})
      }

      void sendPing()
      gpsTimerRef.current = window.setInterval(() => void sendPing(), data.gpsIntervalMs || 4000)
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsUpdating(false)
    }
  }

  const runMilestone = async (path: string, body: Record<string, unknown> = {}) => {
    if (!bookingId) return
    setIsUpdating(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.post<{ message: string }>(`/api/drv_dispatch/trips/${bookingId}/${path}`, body, { headers })
      setNotice(data.message)
      await loadTrip()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsUpdating(false)
    }
  }

  const cancelMidTrip = async () => {
    if (!bookingId) return
    setIsUpdating(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(
        `/api/drv_dispatch/bookings/${bookingId}/cancel-trip`,
        { reason: 'Driver requested reassignment' },
        { headers }
      )
      navigate('/ambulance-tasks')
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsUpdating(false)
    }
  }

  return (
    <main className="app-main">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
        <Link className="text-link" to="/ambulance-tasks" style={{ display: 'inline-flex', gap: 7 }}>
          <FiArrowLeft size={15} /> Back to Driver Console
        </Link>
        <button type="button" className="button button-small button-secondary" onClick={() => void loadTrip()}>
          <FiRefreshCw size={14} /> Refresh Trip
        </button>
      </div>

      {error && (
        <div className="form-alert" role="alert" style={{ marginBottom: 16 }}>
          <FiAlertCircle size={16} /> {error}
        </div>
      )}
      {notice && (
        <div className="form-alert success" role="status" style={{ marginBottom: 16 }}>
          <FiCheck size={16} /> {notice}
        </div>
      )}

      {trip && (
        <div className="doctor-layout-grid">
          <section className="clinical-dossier-panel" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
              <strong>Trip #{trip.booking.id} Route Map</strong>
              <span className="queue-pill queue-calling">{trip.booking.status.replace(/_/g, ' ')}</span>
            </div>
            <div ref={mapContainerRef} style={{ width: '100%', height: 420, borderRadius: 14, border: '1px solid var(--line)' }} />
          </section>

          <aside className="clinical-dossier-panel">
            <h2 style={{ margin: '0 0 8px', fontFamily: 'Manrope, sans-serif' }}>{trip.booking.patient_name}</h2>
            <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--muted)' }}>
              {trip.booking.emergency_type} · Bed Reserved: <strong>{trip.booking.bed_type}</strong>
              {trip.booking.pickup_otp && <> · Pickup OTP: <strong>{trip.booking.pickup_otp}</strong></>}
            </p>

            <div className="dossier-sections" style={{ marginBottom: 16 }}>
              <div className="dossier-item">
                <div className="item-title"><FiMapPin size={14} /> Pickup Address</div>
                <p>
                  {trip.booking.pickup_address}
                  <br />
                  <a href={`tel:${trip.booking.contact_phone}`} className="phone-link">
                    <FiPhoneCall size={13} /> Call Patient ({trip.booking.contact_phone})
                  </a>
                </p>
              </div>

              <div className="dossier-item">
                <div className="item-title"><FiHome size={14} /> Destination Hospital</div>
                <p>
                  <strong>{trip.hospital?.hospital_name}</strong>
                  <br />
                  {trip.hospital?.address}
                </p>
              </div>
            </div>

            <div className="console-master-actions">
              <button
                type="button"
                className={`button button-small ${isGpsRunning ? 'button-danger' : ''}`}
                disabled={isUpdating}
                onClick={startOrSimulateGps}
              >
                {isGpsRunning ? <FiPause size={14} /> : <FiPlay size={14} />}
                {isGpsRunning ? 'Stop Live GPS' : 'Start Live GPS'}
              </button>

              <button
                type="button"
                className="button button-small button-secondary"
                disabled={isUpdating}
                onClick={() => void runMilestone('arrived-pickup')}
              >
                <FiCompass size={14} /> Arrived Pickup
              </button>

              <button
                type="button"
                className="button button-small button-secondary"
                disabled={isUpdating}
                onClick={() => void runMilestone('arrived-pickup', { enRouteHospital: true })}
              >
                <FiTruck size={14} /> En Route Hospital
              </button>

              <button
                type="button"
                className="button button-small"
                disabled={isUpdating}
                onClick={() => void runMilestone('arrived-hospital')}
              >
                <FiCheck size={14} /> Arrived Hospital
              </button>

              <button
                type="button"
                className="button button-small button-secondary"
                disabled={isUpdating}
                onClick={() => void runMilestone('arrived-hospital', { complete: true })}
              >
                Complete Trip
              </button>

              {!['ADMITTED', 'COMPLETED', 'CANCELLED'].includes(trip.booking.status) && (
                <button
                  type="button"
                  className="button button-small button-danger"
                  disabled={isUpdating}
                  onClick={cancelMidTrip}
                >
                  <FiXCircle size={14} /> Cancel & Reassign
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  )
}
