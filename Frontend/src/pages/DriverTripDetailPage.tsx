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
  FiNavigation,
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
import { useSocket } from '../hooks/useSocket'
import {
  buildGoogleMapsDirectionsUrl,
  createPinIcon,
  createVehicleDirectionIcon,
  fetchRoadRoute,
  promoteAlternateRouteIfDiverted,
  renderRouteLayers,
  startRealGpsWatcher,
  swapWithAlternateRoute,
  type RoadRouteResult,
} from '../utils/navigation'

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
    speed?: number | null
    heading?: number | null
  } | null
  ambulance?: {
    current_latitude?: string | number | null
    current_longitude?: string | number | null
    vehicle_number?: string | null
  } | null
}

export function DriverTripDetailPage() {
  const { bookingId } = useParams<{ bookingId: string }>()
  const navigate = useNavigate()
  const { socket } = useSocket()

  const [trip, setTrip] = useState<TripDetailResponse | null>(null)
  const [driverPos, setDriverPos] = useState<{ lat: number; lng: number } | null>(null)
  const [driverHeading, setDriverHeading] = useState<number>(0)
  const [driverSpeedKmh, setDriverSpeedKmh] = useState<number>(0)
  const [followVehicle, setFollowVehicle] = useState<boolean>(true)
  const [routeInfo, setRouteInfo] = useState<RoadRouteResult | null>(null)
  const [rerouteNonce, setRerouteNonce] = useState<number>(0)
  const [isGpsRunning, setIsGpsRunning] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const driverMarkerRef = useRef<L.Marker | null>(null)
  const pickupMarkerRef = useRef<L.Marker | null>(null)
  const hospitalMarkerRef = useRef<L.Marker | null>(null)
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null)
  const routeInfoRef = useRef<RoadRouteResult | null>(null)
  const lastRerouteMsRef = useRef<number>(0)
  const hasFittedRef = useRef<string>('')
  const followVehicleRef = useRef<boolean>(true)
  const driverPosRef = useRef<{ lat: number; lng: number; speedKmh: number; heading: number } | null>(null)
  const stopWatchRef = useRef<(() => void) | null>(null)
  const gpsTimerRef = useRef<number | null>(null)
  const autoStartedRef = useRef<boolean>(false)

  useEffect(() => {
    followVehicleRef.current = followVehicle
  }, [followVehicle])

  useEffect(() => {
    if (driverPos) {
      driverPosRef.current = {
        lat: driverPos.lat,
        lng: driverPos.lng,
        speedKmh: driverSpeedKmh,
        heading: driverHeading,
      }
    }
  }, [driverPos, driverSpeedKmh, driverHeading])

  const loadTrip = useCallback(async () => {
    if (!bookingId) return
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.get<TripDetailResponse>(`/api/eme_book/bookings/${bookingId}`, { headers })
      setError('')
      setTrip(data)
      if (data.latestGps) {
        setDriverPos({ lat: Number(data.latestGps.lat), lng: Number(data.latestGps.lng) })
        if (data.latestGps.heading != null) setDriverHeading(Number(data.latestGps.heading))
        if (data.latestGps.speed != null) setDriverSpeedKmh(Number(data.latestGps.speed))
      } else if (data.ambulance?.current_latitude != null && data.ambulance?.current_longitude != null) {
        setDriverPos({
          lat: Number(data.ambulance.current_latitude),
          lng: Number(data.ambulance.current_longitude),
        })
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
    if (!socket || !bookingId) return
    socket.emit('join_booking', bookingId)
    const onLocation = (payload: { bookingId?: number; lat: number; lng: number; speed?: number | null; heading?: number | null }) => {
      if (String(payload.bookingId) !== String(bookingId)) return
      setDriverPos({ lat: payload.lat, lng: payload.lng })
      if (payload.heading != null) setDriverHeading(Number(payload.heading))
      if (payload.speed != null) setDriverSpeedKmh(Number(payload.speed))
    }
    const onUpdate = (payload: { bookingId?: number }) => {
      if (payload.bookingId && String(payload.bookingId) !== String(bookingId)) return
      void loadTrip()
    }
    const onPatientLocation = (payload: {
      bookingId?: number
      pickupLat: number
      pickupLng: number
      pickupAddress?: string
    }) => {
      if (payload.bookingId && String(payload.bookingId) !== String(bookingId)) return
      setTrip((prev) =>
        prev
          ? {
              ...prev,
              booking: {
                ...prev.booking,
                pickup_lat: payload.pickupLat,
                pickup_lng: payload.pickupLng,
                ...(payload.pickupAddress ? { pickup_address: payload.pickupAddress } : {}),
              },
            }
          : prev
      )
    }
    socket.on('ambulance_location_updated', onLocation)
    socket.on('patient_location_updated', onPatientLocation)
    socket.on('emergency_booking_updated', onUpdate)
    return () => {
      socket.emit('leave_booking', bookingId)
      socket.off('ambulance_location_updated', onLocation)
      socket.off('patient_location_updated', onPatientLocation)
      socket.off('emergency_booking_updated', onUpdate)
    }
  }, [socket, bookingId, loadTrip])

  // 5-second fallback sync for patient's live pickup location while awaiting pickup
  const tripStatus = trip?.booking.status
  useEffect(() => {
    if (!bookingId || !tripStatus) return
    if (!['REQUESTED', 'AMBULANCE_ASSIGNED', 'EN_ROUTE_PICKUP', 'ARRIVED_PICKUP'].includes(tripStatus)) return

    const timer = window.setInterval(async () => {
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const { data } = await api.get<TripDetailResponse>(`/api/eme_book/bookings/${bookingId}`, { headers })
        if (data.booking?.pickup_lat != null && data.booking?.pickup_lng != null) {
          setTrip((prev) =>
            prev
              ? {
                  ...prev,
                  booking: {
                    ...prev.booking,
                    pickup_lat: data.booking.pickup_lat,
                    pickup_lng: data.booking.pickup_lng,
                    pickup_address: data.booking.pickup_address,
                  },
                }
              : prev
          )
        }
      } catch {
        // Ignore transient background poll errors
      }
    }, 2000)

    return () => window.clearInterval(timer)
  }, [bookingId, tripStatus])

  const pLat = trip ? Number(trip.booking.pickup_lat ?? 23.525) : null
  const pLng = trip ? Number(trip.booking.pickup_lng ?? 87.318) : null
  const hLat = trip ? Number(trip.hospital?.latitude ?? 23.5204) : null
  const hLng = trip ? Number(trip.hospital?.longitude ?? 87.3119) : null
  const isHospitalLeg =
    trip != null && ['ARRIVED_PICKUP', 'EN_ROUTE_HOSPITAL', 'ARRIVED_HOSPITAL'].includes(trip.booking.status)
  const navDestLat = isHospitalLeg ? hLat : pLat
  const navDestLng = isHospitalLeg ? hLng : pLng

  useEffect(() => {
    if (!mapContainerRef.current || !trip || pLat == null || pLng == null || hLat == null || hLng == null) return
    const dLat = driverPos?.lat ?? hLat
    const dLng = driverPos?.lng ?? hLng

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([dLat, dLng], 15)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)

      map.on('dragstart', () => {
        setFollowVehicle(false)
      })

      pickupMarkerRef.current = L.marker([pLat, pLng], {
        icon: createPinIcon('#d97706', `Pickup: ${trip.booking.patient_name}`),
        zIndexOffset: 600,
      })
        .addTo(map)
        .bindPopup(`<strong>Pickup Location</strong><br/>${trip.booking.pickup_address}`)

      hospitalMarkerRef.current = L.marker([hLat, hLng], {
        icon: createPinIcon('#087f82', trip.hospital?.hospital_name || 'Hospital'),
        zIndexOffset: 500,
      })
        .addTo(map)
        .bindPopup(`<strong>${trip.hospital?.hospital_name || 'Hospital'}</strong><br/>${trip.hospital?.address || ''}`)

      driverMarkerRef.current = L.marker([dLat, dLng], {
        icon: createVehicleDirectionIcon(trip.ambulance?.vehicle_number || 'Ambulance', driverHeading, '#dc2626'),
        zIndexOffset: 1000,
      }).addTo(map)

      mapRef.current = map
    } else {
      pickupMarkerRef.current?.setLatLng([pLat, pLng])
      hospitalMarkerRef.current?.setLatLng([hLat, hLng])
      if (driverMarkerRef.current) {
        driverMarkerRef.current.setLatLng([dLat, dLng])
        driverMarkerRef.current.setIcon(
          createVehicleDirectionIcon(trip.ambulance?.vehicle_number || 'Ambulance', driverHeading, '#dc2626')
        )
      }
      if (followVehicleRef.current && driverPos) {
        mapRef.current.panTo([dLat, dLng], { animate: true })
      }
    }

    const fitKey = `${trip.booking.id}:${isHospitalLeg ? 'hosp' : 'pickup'}`
    if (hasFittedRef.current !== fitKey && mapRef.current) {
      mapRef.current.fitBounds(L.latLngBounds([[pLat, pLng], [hLat, hLng], [dLat, dLng]]).pad(0.25), { maxZoom: 16 })
      hasFittedRef.current = fitKey
    }
  }, [trip, driverPos, driverHeading, pLat, pLng, hLat, hLng, isHospitalLeg])

  useEffect(() => {
    routeInfoRef.current = routeInfo
  }, [routeInfo])

  const selectAlternateRoute = useCallback((altIdx: number) => {
    setRouteInfo((current) => {
      if (!current) return current
      return swapWithAlternateRoute(current, altIdx) || current
    })
  }, [])

  // Render primary + alternate routes whenever routeInfo updates
  useEffect(() => {
    if (!routeLayerGroupRef.current) return
    if (!routeInfo) {
      routeLayerGroupRef.current.clearLayers()
      return
    }
    renderRouteLayers(routeLayerGroupRef.current, routeInfo, '#0f766e', selectAlternateRoute)
  }, [routeInfo, selectAlternateRoute])

  // Detect driver diversion off active route and immediately switch or recalculate alternate route
  useEffect(() => {
    const current = routeInfoRef.current
    if (!current || !driverPos || navDestLat == null || navDestLng == null) return
    const { offRoute, promoted } = promoteAlternateRouteIfDiverted(driverPos, current, 30)
    if (!offRoute) return

    if (promoted) {
      const id = window.setTimeout(() => {
        setRouteInfo(promoted)
      }, 0)
      return () => window.clearTimeout(id)
    }

    const now = Date.now()
    if (now - lastRerouteMsRef.current >= 2500) {
      lastRerouteMsRef.current = now
      const id = window.setTimeout(() => {
        setRerouteNonce((n) => n + 1)
      }, 0)
      return () => window.clearTimeout(id)
    }
  }, [driverPos, navDestLat, navDestLng])

  const routeOriginLat = Math.round((driverPos?.lat ?? hLat ?? 0) * 10000) / 10000
  const routeOriginLng = Math.round((driverPos?.lng ?? hLng ?? 0) * 10000) / 10000
  const routeHeading = driverSpeedKmh > 3 ? Math.round(driverHeading / 15) * 15 : null

  // Real OSRM road route + alternate routes for active leg
  useEffect(() => {
    const map = mapRef.current
    if (!map || !trip || navDestLat == null || navDestLng == null) return
    if (!routeLayerGroupRef.current) {
      routeLayerGroupRef.current = L.layerGroup().addTo(map)
    }
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      const route = await fetchRoadRoute(
        [
          { lat: routeOriginLat, lng: routeOriginLng },
          { lat: navDestLat, lng: navDestLng },
        ],
        controller.signal,
        routeHeading
      )
      if (controller.signal.aborted || !mapRef.current) return
      const enriched: RoadRouteResult =
        rerouteNonce > 0 ? { ...route, reroutedAt: new Date().toISOString() } : route
      routeInfoRef.current = enriched
      setRouteInfo(enriched)
    }, rerouteNonce > 0 ? 50 : 300)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [trip, navDestLat, navDestLng, routeOriginLat, routeOriginLng, routeHeading, rerouteNonce])

  useEffect(() => {
    return () => {
      if (stopWatchRef.current) {
        stopWatchRef.current()
        stopWatchRef.current = null
      }
      if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current)
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
  }, [])

  const fitFullRoute = () => {
    if (!mapRef.current || pLat == null || pLng == null || hLat == null || hLng == null) return
    const dLat = driverPos?.lat ?? hLat
    const dLng = driverPos?.lng ?? hLng
    setFollowVehicle(false)
    mapRef.current.fitBounds(L.latLngBounds([[pLat, pLng], [hLat, hLng], [dLat, dLng]]).pad(0.25), { maxZoom: 16 })
  }

  const startLiveGpsBroadcast = useCallback(
    async (silent = false) => {
      if (!bookingId || !trip) return
      if (!silent) {
        setError('')
        setIsUpdating(true)
      }
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const { data } = await api.post<{ ambulanceId: number }>(
          `/api/drv_dispatch/trips/${bookingId}/start-gps`,
          {},
          { headers }
        )
        setIsGpsRunning(true)
        setFollowVehicle(true)
        if (!silent) {
          setNotice('Live device GPS broadcasting active (2s sync)')
        }

        let lastPostMs = 0
        const postLocation = async (lat: number, lng: number, speed: number, heading: number, force = false) => {
          const now = Date.now()
          if (!force && now - lastPostMs < 1500) return
          lastPostMs = now
          await api
            .post(
              '/api/amb_gps/location',
              { ambulanceId: data.ambulanceId, bookingId: Number(bookingId), lat, lng, speed, heading },
              { headers }
            )
            .catch(() => {})
        }

        if (stopWatchRef.current) stopWatchRef.current()
        if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current)

        stopWatchRef.current = startRealGpsWatcher(
          driverPosRef.current,
          (sample) => {
            setDriverPos({ lat: sample.lat, lng: sample.lng })
            setDriverHeading(sample.heading)
            setDriverSpeedKmh(sample.speedKmh)
            void postLocation(sample.lat, sample.lng, sample.speedKmh, sample.heading)
          },
          (msg) => {
            if (!silent) setError(msg)
          },
          2000
        )

        if (driverPosRef.current) {
          const curr = driverPosRef.current
          void postLocation(curr.lat, curr.lng, curr.speedKmh, curr.heading, true)
        }

        gpsTimerRef.current = window.setInterval(() => {
          if (driverPosRef.current) {
            const latest = driverPosRef.current
            void postLocation(latest.lat, latest.lng, latest.speedKmh, latest.heading, true)
          }
        }, 2000)
      } catch (err) {
        if (!silent) setError(getApiError(err))
      } finally {
        if (!silent) setIsUpdating(false)
      }
    },
    [bookingId, trip]
  )

  useEffect(() => {
    if (!trip || isGpsRunning || autoStartedRef.current) return
    if (['COMPLETED', 'CANCELLED', 'ADMITTED'].includes(trip.booking.status)) return
    autoStartedRef.current = true
    const id = window.setTimeout(() => {
      void startLiveGpsBroadcast(true)
    }, 0)
    return () => window.clearTimeout(id)
  }, [trip, isGpsRunning, startLiveGpsBroadcast])

  const startOrSimulateGps = async () => {
    if (!bookingId || !trip) return
    if (isGpsRunning) {
      if (stopWatchRef.current) {
        stopWatchRef.current()
        stopWatchRef.current = null
      }
      if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current)
      gpsTimerRef.current = null
      setIsGpsRunning(false)
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/drv_dispatch/trips/${bookingId}/stop-gps`, {}, { headers }).catch(() => {})
      setNotice('GPS sharing paused')
      return
    }

    await startLiveGpsBroadcast(false)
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              <div>
                <strong>Trip #{trip.booking.id} Live Route Map</strong>
                {driverPos && (
                  <small style={{ display: 'block', fontFamily: 'monospace', color: 'var(--muted)' }}>
                    {driverPos.lat.toFixed(5)}, {driverPos.lng.toFixed(5)}
                    {driverSpeedKmh > 0 ? ` · ${driverSpeedKmh} km/h` : ''}
                  </small>
                )}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`button button-small ${followVehicle ? '' : 'button-secondary'}`}
                  onClick={() => {
                    setFollowVehicle((prev) => {
                      const next = !prev
                      if (next && mapRef.current && driverPos) {
                        mapRef.current.panTo([driverPos.lat, driverPos.lng], { animate: true })
                      }
                      return next
                    })
                  }}
                >
                  <FiNavigation size={13} /> {followVehicle ? 'Following Vehicle' : 'Follow Vehicle'}
                </button>
                <button type="button" className="button button-small button-secondary" onClick={fitFullRoute}>
                  Fit Route
                </button>
                {navDestLat != null && navDestLng != null && (
                  <a
                    className="button button-small button-secondary"
                    href={buildGoogleMapsDirectionsUrl(navDestLat, navDestLng, driverPos)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Maps
                  </a>
                )}
                <span className="queue-pill queue-calling">{trip.booking.status.replace(/_/g, ' ')}</span>
              </div>
            </div>

            {routeInfo && (
              <div
                className="form-alert success"
                style={{ marginBottom: 10, padding: '8px 12px', fontSize: 13, flexDirection: 'column', alignItems: 'stretch', gap: 6 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <span>
                    <FiCompass size={14} style={{ marginRight: 6 }} />
                    <strong>{isHospitalLeg ? 'To Hospital:' : 'To Patient Pickup:'}</strong>{' '}
                    {routeInfo.nextInstruction || 'Follow highlighted road route'}
                    {routeInfo.reroutedAt && (
                      <small style={{ marginLeft: 6, fontWeight: 700, color: '#0f766e' }}>(Rerouted)</small>
                    )}
                  </span>
                  {routeInfo.distanceKm != null && (
                    <strong>
                      {routeInfo.distanceKm} km · ~{routeInfo.durationMin} min
                    </strong>
                  )}
                </div>
                {routeInfo.alternatives.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <small style={{ color: '#0f172a', fontWeight: 700 }}>Alternate routes (dashed blue):</small>
                    {routeInfo.alternatives.map((alt, idx) => (
                      <button
                        key={`alt-${idx}`}
                        type="button"
                        className="button button-small button-secondary"
                        style={{ padding: '2px 8px', fontSize: 11.5 }}
                        onClick={() => selectAlternateRoute(idx)}
                      >
                        Alt {idx + 1}: {alt.distanceKm} km (~{alt.durationMin}m)
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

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
                    {pLat != null && pLng != null && (
                      <>
                        <br />
                        <small style={{ fontFamily: 'monospace', color: 'var(--muted)' }}>
                          GPS: {pLat.toFixed(5)}, {pLng.toFixed(5)}
                        </small>
                      </>
                    )}
                    <br />
                    <a href={`tel:${trip.booking.contact_phone}`} className="phone-link">
                      <FiPhoneCall size={13} /> Call Patient ({trip.booking.contact_phone})
                    </a>
                    {pLat != null && pLng != null && (
                      <>
                        {' · '}
                        <a
                          href={buildGoogleMapsDirectionsUrl(pLat, pLng, driverPos)}
                          target="_blank"
                          rel="noreferrer"
                          className="phone-link"
                        >
                          <FiNavigation size={13} /> Navigate to Patient
                        </a>
                      </>
                    )}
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
