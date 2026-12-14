import { useCallback, useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiCheckCircle,
  FiClock,
  FiCompass,
  FiHome,
  FiMapPin,
  FiNavigation,
  FiPause,
  FiPhoneCall,
  FiPlay,
  FiPower,
  FiRefreshCw,
  FiShield,
  FiTruck,
  FiUser,
  FiXCircle,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'
import { useSocket } from '../hooks/useSocket'

type DriverProfile = {
  id: number
  user_id: number
  license_number: string
  vehicle_type: 'BASIC' | 'ADVANCED' | 'ICU'
  vehicle_reg_number: string
  ambulance_id?: number | null
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED'
  rejection_note?: string | null
  cancel_count?: number
}

type DriverAvailability = {
  is_online: boolean
  status: 'OFFLINE' | 'ONLINE' | 'ON_TRIP'
  current_lat?: string | number | null
  current_lng?: string | number | null
  last_seen_at?: string | null
}

type DispatchOffer = {
  id?: number
  offerId?: number
  booking_id?: number
  bookingId?: number
  patient_name?: string
  patientName?: string
  age?: number | null
  gender?: string | null
  contact_phone?: string
  contactPhone?: string
  emergency_type?: string
  emergencyType?: string
  symptoms?: string | null
  pickup_address?: string
  pickupAddress?: string
  hospital_name?: string
  hospitalName?: string
  bed_type?: string
  bedType?: string
  distance_km?: number | string | null
  distanceKm?: number | null
  expires_at?: string
  expiresAt?: string
}

type DriverTrip = {
  id: number
  patient_name: string
  contact_phone: string
  emergency_type: string
  symptoms?: string | null
  pickup_address: string
  pickup_lat?: string | number | null
  pickup_lng?: string | number | null
  hospital_id: number
  hospital_name?: string
  hospital_phone?: string
  hospital_lat?: string | number | null
  hospital_lng?: string | number | null
  ambulance_id?: number | null
  vehicle_number?: string
  bed_type: string
  pickup_otp?: string | null
  status: string
}

function createDriverPin(color: string, label: string) {
  return L.divIcon({
    className: 'carebridge-map-pin',
    html: `<div style="background:${color};color:#fff;font-weight:800;font-size:12px;padding:5px 10px;border-radius:999px;border:2px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,0.28);white-space:nowrap;">${label}</div>`,
    iconSize: [110, 30],
    iconAnchor: [55, 15],
  })
}

export function DriverTasksPage() {
  const { user } = useAuth()
  const { socket, isConnected } = useSocket()

  const [profile, setProfile] = useState<DriverProfile | null>(null)
  const [availability, setAvailability] = useState<DriverAvailability | null>(null)
  const [offers, setOffers] = useState<DispatchOffer[]>([])
  const [activeTrips, setActiveTrips] = useState<DriverTrip[]>([])
  const [pastTrips, setPastTrips] = useState<DriverTrip[]>([])
  const [driverCoords, setDriverCoords] = useState<{ lat: number; lng: number }>({ lat: 23.5204, lng: 87.3119 })
  const [nowMs, setNowMs] = useState(() => Date.now())

  const [isLoading, setIsLoading] = useState(true)
  const [isActionLoading, setIsActionLoading] = useState(false)
  const [isSharingGps, setIsSharingGps] = useState(false)
  const [error, setError] = useState('')
  const [notification, setNotification] = useState('')

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const selfMarkerRef = useRef<L.Marker | null>(null)
  const gpsIntervalRef = useRef<number | null>(null)
  const heartbeatIntervalRef = useRef<number | null>(null)

  const showToast = useCallback((msg: string) => {
    setNotification(msg)
    window.setTimeout(() => {
      setNotification((prev) => (prev === msg ? '' : prev))
    }, 4000)
  }, [])

  const loadDriverHome = useCallback(async () => {
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const [meRes, offersRes, activeRes, pastRes] = await Promise.all([
        api.get<{ profile: DriverProfile | null; availability: DriverAvailability | null }>(
          '/api/drv_dispatch/me',
          { headers }
        ),
        api.get<{ offers: DispatchOffer[] }>('/api/drv_dispatch/offers', { headers }).catch(() => ({ data: { offers: [] } })),
        api.get<{ trips: DriverTrip[] }>('/api/drv_dispatch/my-trips?status=active', { headers }).catch(() => ({ data: { trips: [] } })),
        api.get<{ trips: DriverTrip[] }>('/api/drv_dispatch/my-trips?status=past', { headers }).catch(() => ({ data: { trips: [] } })),
      ])

      setError('')
      setProfile(meRes.data.profile)
      setAvailability(meRes.data.availability)
      setOffers(offersRes.data.offers || [])
      setActiveTrips(activeRes.data.trips || [])
      setPastTrips(pastRes.data.trips || [])

      if (meRes.data.availability?.current_lat != null && meRes.data.availability?.current_lng != null) {
        setDriverCoords({
          lat: Number(meRes.data.availability.current_lat),
          lng: Number(meRes.data.availability.current_lng),
        })
      }
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadDriverHome()
    }, 0)
    return () => window.clearTimeout(id)
  }, [loadDriverHome])

  // Countdown tick for incoming offers
  useEffect(() => {
    if (offers.length === 0) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [offers.length])

  // Socket.IO personal driver room listener
  useEffect(() => {
    if (!socket || !user?.id) return

    socket.emit('join_driver', user.id)

    const onOffer = (offer: DispatchOffer) => {
      setOffers((prev) => {
        const oid = offer.offerId || offer.id
        if (prev.some((p) => (p.offerId || p.id) === oid)) return prev
        return [offer, ...prev]
      })
      showToast('Incoming Emergency Dispatch Offer!')
    }

    const onTaken = (payload: { offerId?: number; bookingId?: number; message?: string }) => {
      setOffers((prev) =>
        prev.filter((o) => {
          const oid = o.offerId || o.id
          const bid = o.bookingId || o.booking_id
          return oid !== payload.offerId && bid !== payload.bookingId
        })
      )
      if (payload.message) showToast(payload.message)
    }

    socket.on('dispatch:offer', onOffer)
    socket.on('dispatch:taken', onTaken)
    socket.on('dispatch:booking_cancelled', onTaken)

    return () => {
      socket.emit('leave_driver', user.id)
      socket.off('dispatch:offer', onOffer)
      socket.off('dispatch:taken', onTaken)
      socket.off('dispatch:booking_cancelled', onTaken)
    }
  }, [socket, user?.id, showToast])

  // Heartbeat ping every 20s while ONLINE
  useEffect(() => {
    if (!availability?.is_online || profile?.verification_status !== 'VERIFIED') {
      if (heartbeatIntervalRef.current) {
        window.clearInterval(heartbeatIntervalRef.current)
        heartbeatIntervalRef.current = null
      }
      return
    }

    const sendHeartbeat = async () => {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api
        .post('/api/drv_dispatch/heartbeat', { lat: driverCoords.lat, lng: driverCoords.lng }, { headers })
        .catch(() => {})
    }

    heartbeatIntervalRef.current = window.setInterval(() => {
      void sendHeartbeat()
    }, 20000)

    return () => {
      if (heartbeatIntervalRef.current) {
        window.clearInterval(heartbeatIntervalRef.current)
        heartbeatIntervalRef.current = null
      }
    }
  }, [availability?.is_online, profile?.verification_status, driverCoords.lat, driverCoords.lng])

  // Driver self-position Leaflet map
  useEffect(() => {
    if (!mapContainerRef.current) return
    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([driverCoords.lat, driverCoords.lng], 14)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)
      selfMarkerRef.current = L.marker([driverCoords.lat, driverCoords.lng], {
        icon: createDriverPin('#087f82', profile?.vehicle_reg_number || 'My Ambulance'),
      }).addTo(map)
      mapRef.current = map
    } else if (selfMarkerRef.current) {
      selfMarkerRef.current.setLatLng([driverCoords.lat, driverCoords.lng])
    }
  }, [driverCoords.lat, driverCoords.lng, profile?.vehicle_reg_number])

  useEffect(() => {
    return () => {
      if (gpsIntervalRef.current) window.clearInterval(gpsIntervalRef.current)
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
  }, [])

  const handleToggleOnline = async () => {
    if (!profile) return
    const nextOnline = !availability?.is_online
    setIsActionLoading(true)
    setError('')

    const commitToggle = async (lat: number, lng: number) => {
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const { data } = await api.patch<{ message: string; availability: DriverAvailability }>(
          '/api/drv_dispatch/availability',
          { isOnline: nextOnline, lat, lng },
          { headers }
        )
        setAvailability(data.availability)
        setDriverCoords({ lat, lng })
        showToast(data.message)
        await loadDriverHome()
      } catch (err) {
        setError(getApiError(err))
      } finally {
        setIsActionLoading(false)
      }
    }

    if (nextOnline && 'geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => void commitToggle(Number(pos.coords.latitude.toFixed(6)), Number(pos.coords.longitude.toFixed(6))),
        () => void commitToggle(driverCoords.lat, driverCoords.lng),
        { timeout: 4000 }
      )
    } else {
      await commitToggle(driverCoords.lat, driverCoords.lng)
    }
  }

  const handleAcceptOffer = async (offer: DispatchOffer) => {
    const offerId = offer.offerId || offer.id
    if (!offerId) return
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/drv_dispatch/offers/${offerId}/accept`, {}, { headers })
      setOffers((prev) => prev.filter((o) => (o.offerId || o.id) !== offerId))
      showToast('Emergency accepted! Proceed to pickup.')
      await loadDriverHome()
    } catch (err) {
      setError(getApiError(err))
      await loadDriverHome()
    } finally {
      setIsActionLoading(false)
    }
  }

  const handleDeclineOffer = async (offer: DispatchOffer) => {
    const offerId = offer.offerId || offer.id
    if (!offerId) return
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/drv_dispatch/offers/${offerId}/decline`, { reason: 'Driver unavailable' }, { headers })
      setOffers((prev) => prev.filter((o) => (o.offerId || o.id) !== offerId))
      showToast('Offer declined. Reassigning to next nearby driver.')
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const currentTrip = activeTrips[0] || null

  const handleToggleTripGps = async () => {
    if (!currentTrip) return
    if (isSharingGps) {
      if (gpsIntervalRef.current) {
        window.clearInterval(gpsIntervalRef.current)
        gpsIntervalRef.current = null
      }
      setIsSharingGps(false)
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/drv_dispatch/trips/${currentTrip.id}/stop-gps`, {}, { headers }).catch(() => {})
      showToast('GPS sharing stopped')
      return
    }

    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.post<{ ambulanceId: number; gpsIntervalMs: number }>(
        `/api/drv_dispatch/trips/${currentTrip.id}/start-gps`,
        {},
        { headers }
      )
      setIsSharingGps(true)
      showToast('Live GPS started & posting every 4s')
      await loadDriverHome()

      let step = 0
      const startLat = driverCoords.lat
      const startLng = driverCoords.lng
      const targetLat =
        currentTrip.status === 'EN_ROUTE_HOSPITAL'
          ? Number(currentTrip.hospital_lat ?? 23.5204)
          : Number(currentTrip.pickup_lat ?? 23.525)
      const targetLng =
        currentTrip.status === 'EN_ROUTE_HOSPITAL'
          ? Number(currentTrip.hospital_lng ?? 87.3119)
          : Number(currentTrip.pickup_lng ?? 87.318)

      const tick = async () => {
        step = (step + 1) % 12
        const f = step / 11
        const lat = Number((startLat + (targetLat - startLat) * f).toFixed(6))
        const lng = Number((startLng + (targetLng - startLng) * f).toFixed(6))
        setDriverCoords({ lat, lng })
        await api
          .post(
            '/api/amb_gps/location',
            { ambulanceId: data.ambulanceId, bookingId: currentTrip.id, lat, lng, speed: 42, heading: 80 },
            { headers }
          )
          .catch(() => {})
      }

      void tick()
      gpsIntervalRef.current = window.setInterval(() => void tick(), data.gpsIntervalMs || 4000)
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const runTripAction = async (path: string, body: Record<string, unknown> = {}) => {
    if (!currentTrip) return
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.post<{ message?: string }>(
        `/api/drv_dispatch/${path}`,
        body,
        { headers }
      )
      if (data.message) showToast(data.message)
      await loadDriverHome()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  return (
    <main className="app-main">
      <Link className="text-link" to="/dashboard" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to dashboard
      </Link>

      <div className="doctor-dashboard-header">
        <div>
          <div className="eyebrow">Rapido-Style Ambulance Dispatch Console</div>
          <h1>Driver Home & Live Dispatch</h1>
          <p>Go online to receive nearby emergency dispatch requests, accept trips, and stream live GPS telemetry.</p>
        </div>

        <div className="doctor-header-controls">
          <span className={`socket-badge ${isConnected ? 'online' : 'offline'}`}>
            <span className="socket-indicator-dot" />
            {isConnected ? 'Dispatch Socket Live' : 'Offline'}
          </span>
          <Link className="button button-small button-secondary" to="/driver/register">
            <FiShield size={15} /> {profile ? 'Driver Profile' : 'Register as Driver'}
          </Link>
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => void loadDriverHome()}
            disabled={isLoading}
          >
            <FiRefreshCw size={15} className={isLoading ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="form-alert" role="alert" style={{ marginBottom: 18 }}>
          <FiAlertCircle size={16} /> {error}
        </div>
      )}
      {notification && (
        <div className="form-alert success" role="status" style={{ marginBottom: 18 }}>
          <FiCheck size={17} /> {notification}
        </div>
      )}

      {/* Onboarding Gate if not registered or not VERIFIED */}
      {!isLoading && !profile && (
        <section className="doctor-call-console" style={{ marginBottom: 22 }}>
          <div className="active-call-empty">
            <div>
              <strong>Complete Ambulance Driver Onboarding</strong>
              <p>Register your driving license, ambulance type, and registration number to start receiving emergency dispatches.</p>
            </div>
            <Link className="button button-small" to="/driver/register">
              Register as Driver
            </Link>
          </div>
        </section>
      )}

      {profile && profile.verification_status !== 'VERIFIED' && (
        <section className="doctor-call-console" style={{ marginBottom: 22 }}>
          <div className="active-call-empty">
            <div>
              <strong>
                Verification Status: {profile.verification_status}{' '}
                {profile.verification_status === 'REJECTED' && profile.rejection_note ? `(${profile.rejection_note})` : ''}
              </strong>
              <p>An administrator must verify your driver profile and documents before you can go ONLINE.</p>
            </div>
            <Link className="button button-small button-secondary" to="/driver/register">
              Review Documents
            </Link>
          </div>
        </section>
      )}

      {/* Online/Offline Banner & Stats */}
      {profile && (
        <>
          <section className="doctor-call-console" style={{ marginBottom: 22 }}>
            <div className="console-top-row" style={{ borderBottom: 'none', paddingBottom: 0 }}>
              <div className="console-status-group">
                <span className="telemetry-icon">
                  <FiTruck size={22} />
                </span>
                <div>
                  <strong style={{ display: 'block', fontSize: 17 }}>
                    {profile.vehicle_reg_number} · {profile.vehicle_type}
                  </strong>
                  <small style={{ color: 'var(--muted)' }}>
                    Status: <strong>{availability?.status || 'OFFLINE'}</strong> · Cancel Count:{' '}
                    <strong>{profile.cancel_count || 0}</strong>
                  </small>
                </div>
              </div>

              <button
                type="button"
                disabled={isActionLoading || profile.verification_status !== 'VERIFIED' || availability?.status === 'ON_TRIP'}
                className={`button ${availability?.is_online ? 'button-danger' : ''}`}
                onClick={handleToggleOnline}
              >
                <FiPower size={17} />
                {availability?.status === 'ON_TRIP'
                  ? 'Currently On Trip'
                  : availability?.is_online
                  ? 'Go OFFLINE'
                  : 'Go ONLINE'}
              </button>
            </div>
          </section>

          <div className="metric-strip" style={{ marginBottom: 22 }}>
            <div className="metric-card">
              <div className="metric-icon amber">
                <FiClock size={20} />
              </div>
              <div className="metric-data">
                <strong>{offers.length}</strong>
                <span>Pending Offers</span>
              </div>
            </div>
            <div className="metric-card">
              <div className="metric-icon rose">
                <FiTruck size={20} />
              </div>
              <div className="metric-data">
                <strong>{activeTrips.length}</strong>
                <span>Active Trip</span>
              </div>
            </div>
            <div className="metric-card">
              <div className="metric-icon mint">
                <FiCheckCircle size={20} />
              </div>
              <div className="metric-data">
                <strong>{pastTrips.length}</strong>
                <span>Completed Trips</span>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Main Split: Live Self Map + Active Trip / Offers */}
      <div className="doctor-layout-grid">
        <section className="clinical-dossier-panel" style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong>Live Driver Position Map</strong>
            <small style={{ fontFamily: 'monospace', color: 'var(--muted)' }}>
              {driverCoords.lat.toFixed(5)}, {driverCoords.lng.toFixed(5)}
            </small>
          </div>
          <div
            ref={mapContainerRef}
            style={{ width: '100%', height: 370, borderRadius: 14, border: '1px solid var(--line)' }}
          />
        </section>

        {/* Right: Active Trip Card or Empty Queue */}
        <section className="clinical-dossier-panel">
          {currentTrip ? (
            <>
              <div className="dossier-header">
                <span className="dossier-avatar">{currentTrip.patient_name[0]}</span>
                <div>
                  <h2>{currentTrip.patient_name}</h2>
                  <div className="dossier-meta">
                    <span>Booking #{currentTrip.id}</span>
                    <span>·</span>
                    <span>{currentTrip.emergency_type}</span>
                    {currentTrip.pickup_otp && (
                      <>
                        <span>·</span>
                        <span>OTP: <strong>{currentTrip.pickup_otp}</strong></span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="dossier-sections" style={{ marginBottom: 16 }}>
                <div className="dossier-item">
                  <div className="item-title"><FiMapPin size={14} /> Pickup</div>
                  <p>
                    {currentTrip.pickup_address}
                    <br />
                    <a href={`tel:${currentTrip.contact_phone}`} className="phone-link">
                      <FiPhoneCall size={13} /> {currentTrip.contact_phone}
                    </a>
                  </p>
                </div>

                <div className="dossier-item">
                  <div className="item-title"><FiHome size={14} /> Receiving Hospital</div>
                  <p>
                    <strong>{currentTrip.hospital_name}</strong> · Bed: <strong>{currentTrip.bed_type}</strong>
                  </p>
                </div>
              </div>

              <div className="console-master-actions">
                <button
                  type="button"
                  className={`button button-small ${isSharingGps ? 'button-danger' : ''}`}
                  disabled={isActionLoading}
                  onClick={handleToggleTripGps}
                >
                  {isSharingGps ? <FiPause size={14} /> : <FiPlay size={14} />}
                  {isSharingGps ? 'Stop GPS' : 'Start GPS'}
                </button>

                <button
                  type="button"
                  className="button button-small button-secondary"
                  disabled={isActionLoading}
                  onClick={() => void runTripAction(`trips/${currentTrip.id}/arrived-pickup`)}
                >
                  <FiCompass size={14} /> Arrived Pickup
                </button>

                <button
                  type="button"
                  className="button button-small button-secondary"
                  disabled={isActionLoading}
                  onClick={() => void runTripAction(`trips/${currentTrip.id}/arrived-pickup`, { enRouteHospital: true })}
                >
                  En Route Hospital
                </button>

                <button
                  type="button"
                  className="button button-small"
                  disabled={isActionLoading}
                  onClick={() => void runTripAction(`trips/${currentTrip.id}/arrived-hospital`)}
                >
                  <FiCheck size={14} /> Arrived Hospital
                </button>

                <button
                  type="button"
                  className="button button-small button-secondary"
                  disabled={isActionLoading}
                  onClick={() => void runTripAction(`trips/${currentTrip.id}/arrived-hospital`, { complete: true })}
                >
                  Complete Trip
                </button>

                <button
                  type="button"
                  className="button button-small button-danger"
                  disabled={isActionLoading}
                  onClick={() => void runTripAction(`bookings/${currentTrip.id}/cancel-trip`, { reason: 'Driver cancelled' })}
                >
                  <FiXCircle size={14} /> Cancel Trip
                </button>

                <Link className="button button-small button-secondary" to={`/driver/trips/${currentTrip.id}`}>
                  <FiNavigation size={14} /> Full Trip Map
                </Link>
              </div>
            </>
          ) : (
            <div className="empty-state-box">
              <FiTruck size={32} />
              <p>
                {availability?.is_online
                  ? 'You are ONLINE. Incoming nearby emergency requests will appear automatically below.'
                  : 'Toggle Go ONLINE above to receive nearby emergency ambulance requests.'}
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Rapido-style Incoming Offer Bottom Sheet */}
      {offers.length > 0 && (
        <div className="rapido-offer-sheet" role="dialog" aria-label="Incoming Dispatch Offer">
          {offers.slice(0, 1).map((offer) => {
            const oid = offer.offerId || offer.id
            const expMs = new Date(offer.expiresAt || offer.expires_at || nowMs).getTime()
            const secsLeft = Math.max(0, Math.ceil((expMs - nowMs) / 1000))
            const dist = offer.distanceKm ?? offer.distance_km
            const age = offer.age
            const gender = offer.gender

            return (
              <div key={oid} className="rapido-offer-card">
                <div className="offer-countdown-ring">
                  <strong>{secsLeft}s</strong>
                </div>

                <div className="offer-body">
                  <div className="offer-eyebrow">NEW EMERGENCY REQUEST · {dist != null ? `${dist} KM AWAY` : 'NEARBY'}</div>
                  <h3>
                    {offer.emergencyType || offer.emergency_type} — {offer.patientName || offer.patient_name}
                  </h3>
                  <p>
                    <FiUser size={13} /> {age ? `${age} yrs` : 'Age N/A'} {gender ? `(${gender})` : ''} ·{' '}
                    <FiMapPin size={13} /> {offer.pickupAddress || offer.pickup_address}
                  </p>
                  <small>
                    <FiHome size={12} /> Destination: <strong>{offer.hospitalName || offer.hospital_name}</strong> (Bed:{' '}
                    {offer.bedType || offer.bed_type})
                  </small>
                </div>

                <div className="offer-actions">
                  <button
                    type="button"
                    className="button offer-accept-btn"
                    disabled={isActionLoading}
                    onClick={() => void handleAcceptOffer(offer)}
                  >
                    <FiCheck size={16} /> ACCEPT
                  </button>
                  <button
                    type="button"
                    className="button button-danger offer-decline-btn"
                    disabled={isActionLoading}
                    onClick={() => void handleDeclineOffer(offer)}
                  >
                    <FiXCircle size={16} /> DECLINE
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </main>
  )
}
