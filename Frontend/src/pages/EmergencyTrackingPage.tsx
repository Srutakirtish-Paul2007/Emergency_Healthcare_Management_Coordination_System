import { useCallback, useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheckCircle,
  FiClock,
  FiHome,
  FiMapPin,
  FiNavigation,
  FiPhoneCall,
  FiRefreshCw,
  FiTruck,
  FiUser,
  FiXCircle,
} from 'react-icons/fi'
import { Link, useParams } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'
import { useSocket } from '../hooks/useSocket'

type BookingDetails = {
  booking: {
    id: number
    patient_id?: number | null
    patient_name: string
    age?: number | null
    gender?: string | null
    contact_phone: string
    emergency_type: string
    symptoms?: string | null
    pickup_address: string
    pickup_lat?: string | number | null
    pickup_lng?: string | number | null
    hospital_id: number
    bed_type: string
    ambulance_id?: number | null
    pickup_otp?: string | null
    status: string
    notes?: string | null
    created_at: string
  }
  hospital: {
    id: number
    hospital_name: string
    address: string
    city: string
    phone_no: string
    latitude: string | number
    longitude: string | number
  } | null
  ambulance: {
    id: number
    vehicle_number: string
    type: string
    status: string
    driver_name?: string | null
    driver_phone?: string | null
    current_latitude?: string | number | null
    current_longitude?: string | number | null
  } | null
  assignedDriver?: {
    userId: number
    name: string
    phone?: string | null
    photoUrl?: string | null
    vehicleNumber?: string | null
    vehicleType?: string | null
    pickupOtp?: string | null
  } | null
  reservation: {
    id: number
    bed_type: string
    quantity: number
    status: string
    reserved_at: string
  } | null
  admission: {
    id: number
    status: string
    admitted_at: string
  } | null
  latestGps: {
    lat: number
    lng: number
    speed: number | null
    heading: number | null
    timestamp: string
  } | null
}

type GpsPoint = {
  id: number
  lat: number
  lng: number
  speed: number | null
  heading: number | null
  timestamp: string
}

type EtaInfo = {
  distanceKm: number | null
  etaMinutes: number | null
  speedKmh: number
  targetType: 'PICKUP' | 'HOSPITAL'
}

const STATUS_TIMELINE = [
  { key: 'REQUESTED', label: 'Request Logged' },
  { key: 'AMBULANCE_ASSIGNED', label: 'Ambulance Dispatched' },
  { key: 'EN_ROUTE_PICKUP', label: 'En Route to Pickup' },
  { key: 'ARRIVED_PICKUP', label: 'Arrived at Pickup' },
  { key: 'EN_ROUTE_HOSPITAL', label: 'En Route to Hospital' },
  { key: 'ARRIVED_HOSPITAL', label: 'Arrived at Hospital' },
  { key: 'ADMITTED', label: 'Admitted to IPD' },
]

function createMarkerIcon(bgColor: string, label: string) {
  return L.divIcon({
    className: 'carebridge-map-pin',
    html: `<div style="background:${bgColor};color:#fff;font-weight:800;font-size:12px;padding:6px 10px;border-radius:999px;border:2px solid #fff;box-shadow:0 6px 16px rgba(0,0,0,0.28);white-space:nowrap;">${label}</div>`,
    iconSize: [110, 32],
    iconAnchor: [55, 16],
  })
}

export function EmergencyTrackingPage() {
  const { bookingId } = useParams<{ bookingId: string }>()
  const { socket, isConnected } = useSocket()

  const [details, setDetails] = useState<BookingDetails | null>(null)
  const [history, setHistory] = useState<GpsPoint[]>([])
  const [eta, setEta] = useState<EtaInfo | null>(null)
  const [livePosition, setLivePosition] = useState<{ lat: number; lng: number; speed?: number | null } | null>(null)
  const [dispatchMessage, setDispatchMessage] = useState('')
  const [noDriverFound, setNoDriverFound] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [isUpdating, setIsUpdating] = useState(false)

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const ambMarkerRef = useRef<L.Marker | null>(null)
  const pickupMarkerRef = useRef<L.Marker | null>(null)
  const hospitalMarkerRef = useRef<L.Marker | null>(null)
  const polylineRef = useRef<L.Polyline | null>(null)

  const fetchTrackingData = useCallback(async () => {
    if (!bookingId) return
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const [detailRes, histRes, etaRes] = await Promise.all([
        api.get<BookingDetails>(`/api/eme_book/bookings/${bookingId}`, { headers }),
        api.get<{ history: GpsPoint[] }>(`/api/amb_gps/history/${bookingId}`, { headers }),
        api.get<EtaInfo>(`/api/amb_gps/eta/${bookingId}`, { headers }),
      ])

      setError('')
      setDetails(detailRes.data)
      setHistory(histRes.data.history || [])
      setEta(etaRes.data)

      if (detailRes.data.latestGps) {
        setLivePosition({
          lat: detailRes.data.latestGps.lat,
          lng: detailRes.data.latestGps.lng,
          speed: detailRes.data.latestGps.speed,
        })
      }
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsLoading(false)
    }
  }, [bookingId])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void fetchTrackingData()
    }, 0)
    return () => window.clearTimeout(id)
  }, [fetchTrackingData])

  // Subscribe to Socket.IO room booking:${bookingId}
  useEffect(() => {
    if (!socket || !bookingId) return

    socket.emit('join_booking', bookingId)

    const onLocationUpdate = (payload: { bookingId?: number; lat: number; lng: number; speed?: number | null; heading?: number | null; timestamp: string }) => {
      if (String(payload.bookingId) !== String(bookingId)) return
      setLivePosition({ lat: payload.lat, lng: payload.lng, speed: payload.speed })
      setHistory((prev) => [
        ...prev,
        {
          id: Date.now(),
          lat: payload.lat,
          lng: payload.lng,
          speed: payload.speed ?? null,
          heading: payload.heading ?? null,
          timestamp: payload.timestamp,
        },
      ])
      // Refresh ETA on new ping
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      void api
        .get<EtaInfo>(`/api/amb_gps/eta/${bookingId}`, { headers })
        .then((r) => setEta(r.data))
        .catch(() => {})
    }

    const onBookingUpdate = (payload: { bookingId?: number }) => {
      if (payload.bookingId && String(payload.bookingId) !== String(bookingId)) return
      void fetchTrackingData()
    }

    const onDriverAssigned = (payload: { bookingId?: number }) => {
      if (payload.bookingId && String(payload.bookingId) !== String(bookingId)) return
      setDispatchMessage('')
      setNoDriverFound(false)
      void fetchTrackingData()
    }

    const onReassigning = (payload: { bookingId?: number; message?: string }) => {
      if (payload.bookingId && String(payload.bookingId) !== String(bookingId)) return
      setDispatchMessage(payload.message || 'Looking for nearby ambulance...')
      setNoDriverFound(false)
      void fetchTrackingData()
    }

    const onNoDriver = (payload: { bookingId?: number; message?: string }) => {
      if (payload.bookingId && String(payload.bookingId) !== String(bookingId)) return
      setNoDriverFound(true)
      setDispatchMessage(payload.message || 'No nearby driver found. Please retry or call hospital directly.')
    }

    socket.on('ambulance_location_updated', onLocationUpdate)
    socket.on('emergency_booking_updated', onBookingUpdate)
    socket.on('dispatch:assigned', onDriverAssigned)
    socket.on('dispatch:reassigning', onReassigning)
    socket.on('dispatch:no_driver', onNoDriver)
    socket.on('dispatch:cancelled', onBookingUpdate)

    return () => {
      socket.emit('leave_booking', bookingId)
      socket.off('ambulance_location_updated', onLocationUpdate)
      socket.off('emergency_booking_updated', onBookingUpdate)
      socket.off('dispatch:assigned', onDriverAssigned)
      socket.off('dispatch:reassigning', onReassigning)
      socket.off('dispatch:no_driver', onNoDriver)
      socket.off('dispatch:cancelled', onBookingUpdate)
    }
  }, [socket, bookingId, fetchTrackingData])

  // Initialize Leaflet map once container & coordinates exist
  useEffect(() => {
    if (!mapContainerRef.current || !details) return

    const pickupLat = Number(details.booking.pickup_lat ?? details.hospital?.latitude ?? 23.5204)
    const pickupLng = Number(details.booking.pickup_lng ?? details.hospital?.longitude ?? 87.3119)
    const hospLat = Number(details.hospital?.latitude ?? pickupLat)
    const hospLng = Number(details.hospital?.longitude ?? pickupLng)
    const ambLat = livePosition?.lat ?? Number(details.ambulance?.current_latitude ?? pickupLat)
    const ambLng = livePosition?.lng ?? Number(details.ambulance?.current_longitude ?? pickupLng)

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([ambLat, ambLng], 13)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)
      mapRef.current = map
    }

    const map = mapRef.current

    if (!pickupMarkerRef.current) {
      pickupMarkerRef.current = L.marker([pickupLat, pickupLng], {
        icon: createMarkerIcon('#d97706', 'Pickup'),
      })
        .addTo(map)
        .bindPopup(`<strong>Pickup Location</strong><br/>${details.booking.pickup_address}`)
    } else {
      pickupMarkerRef.current.setLatLng([pickupLat, pickupLng])
    }

    if (!hospitalMarkerRef.current && details.hospital) {
      hospitalMarkerRef.current = L.marker([hospLat, hospLng], {
        icon: createMarkerIcon('#087f82', details.hospital.hospital_name),
      })
        .addTo(map)
        .bindPopup(`<strong>${details.hospital.hospital_name}</strong><br/>${details.hospital.address}`)
    } else if (hospitalMarkerRef.current && details.hospital) {
      hospitalMarkerRef.current.setLatLng([hospLat, hospLng])
    }

    if (details.ambulance) {
      if (!ambMarkerRef.current) {
        ambMarkerRef.current = L.marker([ambLat, ambLng], {
          icon: createMarkerIcon('#dc2626', `Ambulance ${details.ambulance.vehicle_number}`),
        })
          .addTo(map)
          .bindPopup(`<strong>${details.ambulance.vehicle_number}</strong><br/>Type: ${details.ambulance.type.toUpperCase()}`)
      } else {
        ambMarkerRef.current.setLatLng([ambLat, ambLng])
      }
    }

    const trailCoords: L.LatLngExpression[] = history.map((pt) => [pt.lat, pt.lng])
    if (trailCoords.length === 0) {
      trailCoords.push([ambLat, ambLng], [pickupLat, pickupLng], [hospLat, hospLng])
    } else {
      trailCoords.push([hospLat, hospLng])
    }

    if (!polylineRef.current) {
      polylineRef.current = L.polyline(trailCoords, { color: '#087f82', weight: 4, dashArray: '6 6' }).addTo(map)
    } else {
      polylineRef.current.setLatLngs(trailCoords)
    }

    const bounds = L.latLngBounds([
      [pickupLat, pickupLng],
      [hospLat, hospLng],
      [ambLat, ambLng],
    ])
    map.fitBounds(bounds.pad(0.25), { maxZoom: 15 })
  }, [details, livePosition, history])

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
  }, [])

  const handleCancelBooking = async () => {
    if (!bookingId) return
    setIsUpdating(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.patch(`/api/eme_book/bookings/${bookingId}/status`, { status: 'CANCELLED' }, { headers })
      await fetchTrackingData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsUpdating(false)
    }
  }

  const currentIdx = STATUS_TIMELINE.findIndex((s) => s.key === details?.booking.status)

  return (
    <main className="app-main">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <Link className="text-link" to="/emergency" style={{ display: 'inline-flex', gap: 7 }}>
          <FiArrowLeft size={15} /> Back to Emergency Booking
        </Link>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className={`socket-badge ${isConnected ? 'online' : 'offline'}`}>
            <span className="socket-indicator-dot" />
            {isConnected ? `Live Room booking:${bookingId}` : 'Reconnecting...'}
          </span>
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => void fetchTrackingData()}
            disabled={isLoading}
          >
            <FiRefreshCw size={14} className={isLoading ? 'spin' : ''} /> Sync
          </button>
        </div>
      </div>

      <div className="page-heading" style={{ marginBottom: 20 }}>
        <div className="eyebrow">Real-Time Ambulance Telemetry & Pre-Arrival Coordination</div>
        <h1>Emergency Tracking #{bookingId}</h1>
        <p>
          {details
            ? `${details.booking.patient_name} · ${details.booking.emergency_type} · Destination: ${details.hospital?.hospital_name || 'Assigned Hospital'}`
            : 'Loading emergency dispatch details...'}
        </p>
      </div>

      {error && (
        <div className="form-alert" role="alert" style={{ marginBottom: 18 }}>
          <FiAlertCircle size={16} /> {error}
        </div>
      )}

      {details && details.booking.status === 'REQUESTED' && (
        <div
          className={`form-alert ${noDriverFound ? '' : 'success'}`}
          role="status"
          style={{ marginBottom: 18, justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
        >
          <span>
            <FiTruck size={16} style={{ marginRight: 6 }} />
            {dispatchMessage || 'Looking for nearby ambulance... Sending emergency offers to online verified drivers.'}
          </span>
          {noDriverFound && (
            <Link className="button button-small" to="/emergency">
              Retry Booking
            </Link>
          )}
        </div>
      )}

      {details && (
        <>
          {/* Live ETA & Status Summary Strip */}
          <div className="metric-strip" style={{ marginBottom: 22 }}>
            <div className="metric-card">
              <div className="metric-icon teal">
                <FiNavigation size={20} />
              </div>
              <div className="metric-data">
                <strong>{eta?.etaMinutes != null ? `${eta.etaMinutes} min` : 'Pending GPS'}</strong>
                <span>ETA to {eta?.targetType === 'PICKUP' ? 'Pickup' : 'Hospital'}</span>
              </div>
            </div>

            <div className="metric-card">
              <div className="metric-icon amber">
                <FiMapPin size={20} />
              </div>
              <div className="metric-data">
                <strong>{eta?.distanceKm != null ? `${eta.distanceKm} km` : '—'}</strong>
                <span>Remaining Distance</span>
              </div>
            </div>

            <div className="metric-card">
              <div className="metric-icon mint">
                <FiHome size={20} />
              </div>
              <div className="metric-data">
                <strong>{details.booking.bed_type}</strong>
                <span>Bed: {details.reservation?.status || 'RESERVED'}</span>
              </div>
            </div>

            <div className="metric-card">
              <div className="metric-icon rose">
                <FiTruck size={20} />
              </div>
              <div className="metric-data">
                <strong>{details.ambulance?.vehicle_number || 'Assigning'}</strong>
                <span>{details.booking.status.replace(/_/g, ' ')}</span>
              </div>
            </div>
          </div>

          <div className="doctor-layout-grid">
            {/* Left: Live Leaflet Map */}
            <section className="clinical-dossier-panel" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <strong style={{ fontSize: 15, color: 'var(--ink)' }}>Live Ambulance & Route Map</strong>
                {livePosition && (
                  <small style={{ color: 'var(--muted)', fontFamily: 'monospace' }}>
                    {livePosition.lat.toFixed(5)}, {livePosition.lng.toFixed(5)}
                    {livePosition.speed ? ` · ${livePosition.speed} km/h` : ''}
                  </small>
                )}
              </div>
              <div
                ref={mapContainerRef}
                style={{ width: '100%', height: 410, borderRadius: 14, overflow: 'hidden', border: '1px solid var(--line)' }}
              />
            </section>

            {/* Right: Timeline + Contacts + Pre-Admission Info */}
            <aside className="clinical-dossier-panel">
              <h2 style={{ margin: '0 0 14px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>
                Dispatch & Admission Timeline
              </h2>

              <div className="tracking-timeline">
                {STATUS_TIMELINE.map((step, idx) => {
                  const done = currentIdx >= idx
                  const isCurrent = currentIdx === idx
                  return (
                    <div key={step.key} className={`timeline-step ${done ? 'done' : ''} ${isCurrent ? 'current' : ''}`}>
                      <span className="timeline-dot">
                        {done ? <FiCheckCircle size={14} /> : <FiClock size={14} />}
                      </span>
                      <div>
                        <strong>{step.label}</strong>
                        <small>{step.key}</small>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="dossier-sections" style={{ marginTop: 18 }}>
                <div className="dossier-item">
                  <div className="item-title">
                    <FiHome size={15} /> Receiving Hospital & Reserved Bed
                  </div>
                  <p>
                    <strong>{details.hospital?.hospital_name}</strong> ({details.booking.bed_type} Bed —{' '}
                    <strong>{details.reservation?.status || 'RESERVED'}</strong>)
                    <br />
                    {details.hospital?.address}, {details.hospital?.city}
                    <br />
                    <a href={`tel:${details.hospital?.phone_no}`} className="phone-link">
                      <FiPhoneCall size={13} /> {details.hospital?.phone_no}
                    </a>
                  </p>
                </div>

                <div className="dossier-item" style={{ background: '#f0fdf4', borderColor: '#bbf7d0' }}>
                  <div className="item-title" style={{ color: '#166534' }}>
                    <FiTruck size={15} /> Assigned Driver & Ambulance
                  </div>
                  {details.assignedDriver || details.ambulance ? (
                    <div className="assigned-driver-card">
                      {details.assignedDriver?.photoUrl ? (
                        <img
                          src={details.assignedDriver.photoUrl}
                          alt={details.assignedDriver.name}
                          className="driver-photo-avatar"
                        />
                      ) : (
                        <span className="driver-initials-avatar">
                          {(details.assignedDriver?.name || details.ambulance?.driver_name || 'D')[0]}
                        </span>
                      )}
                      <div style={{ flex: 1 }}>
                        <strong style={{ display: 'block', fontSize: 15, color: 'var(--ink)' }}>
                          {details.assignedDriver?.name || details.ambulance?.driver_name || 'Assigned Driver'}
                        </strong>
                        <small style={{ display: 'block', color: 'var(--muted)' }}>
                          Vehicle:{' '}
                          <strong>
                            {details.assignedDriver?.vehicleNumber || details.ambulance?.vehicle_number}
                          </strong>{' '}
                          ({details.assignedDriver?.vehicleType || details.ambulance?.type?.toUpperCase()})
                        </small>
                        {(details.assignedDriver?.phone || details.ambulance?.driver_phone) && (
                          <a
                            href={`tel:${details.assignedDriver?.phone || details.ambulance?.driver_phone}`}
                            className="phone-link"
                            style={{ display: 'inline-flex', gap: 5, marginTop: 4 }}
                          >
                            <FiPhoneCall size={13} />{' '}
                            {details.assignedDriver?.phone || details.ambulance?.driver_phone}
                          </a>
                        )}
                      </div>
                      {(details.assignedDriver?.pickupOtp || details.booking.pickup_otp) && (
                        <div className="pickup-otp-badge">
                          <span>OTP</span>
                          <strong>{details.assignedDriver?.pickupOtp || details.booking.pickup_otp}</strong>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p>Looking for nearby available ambulance driver...</p>
                  )}
                </div>

                <div className="dossier-item">
                  <div className="item-title">
                    <FiUser size={15} /> Pre-Arrival Patient Summary
                  </div>
                  <p>
                    <strong>{details.booking.patient_name}</strong>
                    {details.booking.age ? ` (${details.booking.age} yrs)` : ''} · {details.booking.emergency_type}
                    <br />
                    Symptoms: {details.booking.symptoms || 'Recorded with dispatch'}
                  </p>
                </div>
              </div>

              {!['ADMITTED', 'COMPLETED', 'CANCELLED'].includes(details.booking.status) && (
                <div style={{ marginTop: 16 }}>
                  <button
                    type="button"
                    className="button button-small button-danger"
                    disabled={isUpdating}
                    onClick={handleCancelBooking}
                    style={{ width: '100%' }}
                  >
                    <FiXCircle size={15} /> Cancel Booking & Release Reserved Bed
                  </button>
                </div>
              )}
            </aside>
          </div>
        </>
      )}
    </main>
  )
}
