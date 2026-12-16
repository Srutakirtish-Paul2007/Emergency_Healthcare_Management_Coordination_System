import axios from 'axios'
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
  pickup_lat?: number | string | null
  pickupLat?: number | null
  pickup_lng?: number | string | null
  pickupLng?: number | null
  hospital_name?: string
  hospitalName?: string
  hospital_lat?: number | string | null
  hospitalLat?: number | null
  hospital_lng?: number | string | null
  hospitalLng?: number | null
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

type AcceptedDriverSummary = {
  userId?: number | null
  name: string
  phone?: string | null
  vehicleNumber?: string | null
  vehicleType?: string | null
  photoUrl?: string | null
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
  const [driverHeading, setDriverHeading] = useState<number>(0)
  const [driverSpeedKmh, setDriverSpeedKmh] = useState<number>(0)
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null)
  const [patientSyncedAt, setPatientSyncedAt] = useState<string>('')
  const [followVehicle, setFollowVehicle] = useState<boolean>(true)
  const [routeInfo, setRouteInfo] = useState<RoadRouteResult | null>(null)
  const [rerouteNonce, setRerouteNonce] = useState<number>(0)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const [isLoading, setIsLoading] = useState(true)
  const [isActionLoading, setIsActionLoading] = useState(false)
  const [isSharingGps, setIsSharingGps] = useState(false)
  const [error, setError] = useState('')
  const [notification, setNotification] = useState('')
  const [takenByWinner, setTakenByWinner] = useState<{
    bookingId?: number
    driver: AcceptedDriverSummary
  } | null>(null)

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const selfMarkerRef = useRef<L.Marker | null>(null)
  const pickupMarkerRef = useRef<L.Marker | null>(null)
  const hospitalMarkerRef = useRef<L.Marker | null>(null)
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null)
  const routeInfoRef = useRef<RoadRouteResult | null>(null)
  const lastRerouteMsRef = useRef<number>(0)
  const fittedTargetKeyRef = useRef<string>('')
  const followVehicleRef = useRef<boolean>(true)
  const driverCoordsRef = useRef<{ lat: number; lng: number; speedKmh: number; heading: number }>({
    lat: 23.5204,
    lng: 87.3119,
    speedKmh: 0,
    heading: 0,
  })
  const stopGpsWatchRef = useRef<(() => void) | null>(null)
  const gpsIntervalRef = useRef<number | null>(null)
  const heartbeatIntervalRef = useRef<number | null>(null)
  const autoStartedTripIdRef = useRef<number | null>(null)

  useEffect(() => {
    followVehicleRef.current = followVehicle
  }, [followVehicle])

  useEffect(() => {
    driverCoordsRef.current = {
      lat: driverCoords.lat,
      lng: driverCoords.lng,
      speedKmh: driverSpeedKmh,
      heading: driverHeading,
    }
  }, [driverCoords.lat, driverCoords.lng, driverSpeedKmh, driverHeading])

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
      // Silently remove offer so drivers who did not accept see it disappear and stay ready for the next call
      setOffers((prev) =>
        prev.filter((o) => {
          const oid = o.offerId || o.id
          const bid = o.bookingId || o.booking_id
          return oid !== payload.offerId && bid !== payload.bookingId
        })
      )
    }

    const onPatientLocation = (payload: {
      bookingId?: number
      pickupLat: number
      pickupLng: number
      pickupAddress?: string
    }) => {
      if (!payload.bookingId) return
      setOffers((prev) =>
        prev.map((o) =>
          Number(o.bookingId || o.booking_id) === Number(payload.bookingId)
            ? {
                ...o,
                pickupLat: payload.pickupLat,
                pickupLng: payload.pickupLng,
                pickup_lat: payload.pickupLat,
                pickup_lng: payload.pickupLng,
                ...(payload.pickupAddress
                  ? { pickupAddress: payload.pickupAddress, pickup_address: payload.pickupAddress }
                  : {}),
              }
            : o
        )
      )
      setActiveTrips((prev) =>
        prev.map((t) =>
          Number(t.id) === Number(payload.bookingId)
            ? {
                ...t,
                pickup_lat: payload.pickupLat,
                pickup_lng: payload.pickupLng,
                ...(payload.pickupAddress ? { pickup_address: payload.pickupAddress } : {}),
              }
            : t
        )
      )
      setPatientSyncedAt(new Date().toISOString())
    }

    socket.on('dispatch:offer', onOffer)
    socket.on('dispatch:taken', onTaken)
    socket.on('dispatch:booking_cancelled', onTaken)
    socket.on('patient_location_updated', onPatientLocation)

    return () => {
      socket.emit('leave_driver', user.id)
      socket.off('dispatch:offer', onOffer)
      socket.off('dispatch:taken', onTaken)
      socket.off('dispatch:booking_cancelled', onTaken)
      socket.off('patient_location_updated', onPatientLocation)
    }
  }, [socket, user?.id, showToast])

  // Heartbeat ping every 20s while ONLINE (uses ref so interval doesn't reset on every coordinate change)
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
      const { lat, lng } = driverCoordsRef.current
      await api.post('/api/drv_dispatch/heartbeat', { lat, lng }, { headers }).catch(() => {})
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
  }, [availability?.is_online, profile?.verification_status])

  const currentTrip = activeTrips[0] || null
  const activeOffer = !currentTrip ? offers[0] || null : null
  const activeBookingRoomId = currentTrip?.id || activeOffer?.bookingId || activeOffer?.booking_id || null
  const currentTripStatus = currentTrip?.status || null

  // Also join booking:${bookingId} room & keep a 5s silent pickup-coordinate sync fallback while awaiting pickup
  useEffect(() => {
    if (!activeBookingRoomId) return
    if (socket) {
      socket.emit('join_booking', activeBookingRoomId)
    }

    const awaitingPickup =
      !currentTripStatus ||
      ['REQUESTED', 'AMBULANCE_ASSIGNED', 'EN_ROUTE_PICKUP', 'ARRIVED_PICKUP'].includes(currentTripStatus)

    let pollTimer: number | null = null
    if (awaitingPickup) {
      pollTimer = window.setInterval(async () => {
        try {
          const token = getAuthToken()
          const headers = token ? { Authorization: `Bearer ${token}` } : {}
          const { data } = await api.get<{
            booking: { id: number; pickup_lat?: number | string | null; pickup_lng?: number | string | null; pickup_address?: string }
          }>(`/api/eme_book/bookings/${activeBookingRoomId}`, { headers })
          const pLat = data.booking?.pickup_lat != null ? Number(data.booking.pickup_lat) : null
          const pLng = data.booking?.pickup_lng != null ? Number(data.booking.pickup_lng) : null
          if (pLat == null || pLng == null) return

          setActiveTrips((prev) =>
            prev.map((t) =>
              t.id === data.booking.id
                ? { ...t, pickup_lat: pLat, pickup_lng: pLng, pickup_address: data.booking.pickup_address || t.pickup_address }
                : t
            )
          )
          setOffers((prev) =>
            prev.map((o) =>
              Number(o.bookingId || o.booking_id) === data.booking.id
                ? {
                    ...o,
                    pickupLat: pLat,
                    pickupLng: pLng,
                    pickup_lat: pLat,
                    pickup_lng: pLng,
                    ...(data.booking.pickup_address
                      ? { pickupAddress: data.booking.pickup_address, pickup_address: data.booking.pickup_address }
                      : {}),
                  }
                : o
            )
          )
          setPatientSyncedAt(new Date().toISOString())
        } catch {
          // Ignore background poll error
        }
      }, 2000)
    }

    return () => {
      if (socket) {
        socket.emit('leave_booking', activeBookingRoomId)
      }
      if (pollTimer) {
        window.clearInterval(pollTimer)
      }
    }
  }, [socket, activeBookingRoomId, currentTripStatus])

  const pickupLatRaw = currentTrip ? currentTrip.pickup_lat : activeOffer?.pickupLat ?? activeOffer?.pickup_lat
  const pickupLngRaw = currentTrip ? currentTrip.pickup_lng : activeOffer?.pickupLng ?? activeOffer?.pickup_lng
  const pickupLat = pickupLatRaw != null && Number.isFinite(Number(pickupLatRaw)) ? Number(pickupLatRaw) : null
  const pickupLng = pickupLngRaw != null && Number.isFinite(Number(pickupLngRaw)) ? Number(pickupLngRaw) : null
  const pickupLabel = currentTrip
    ? `Patient: ${currentTrip.patient_name}`
    : activeOffer
    ? `Pickup: ${activeOffer.patientName || activeOffer.patient_name || 'Patient'}`
    : 'Patient Pickup'

  const hospLatRaw = currentTrip ? currentTrip.hospital_lat : activeOffer?.hospitalLat ?? activeOffer?.hospital_lat
  const hospLngRaw = currentTrip ? currentTrip.hospital_lng : activeOffer?.hospitalLng ?? activeOffer?.hospital_lng
  const hospitalLat = hospLatRaw != null && Number.isFinite(Number(hospLatRaw)) ? Number(hospLatRaw) : null
  const hospitalLng = hospLngRaw != null && Number.isFinite(Number(hospLngRaw)) ? Number(hospLngRaw) : null
  const hospitalLabel = currentTrip
    ? currentTrip.hospital_name || 'Hospital'
    : activeOffer?.hospitalName || activeOffer?.hospital_name || 'Hospital'

  const isHospitalLeg =
    currentTrip != null && ['ARRIVED_PICKUP', 'EN_ROUTE_HOSPITAL', 'ARRIVED_HOSPITAL'].includes(currentTrip.status)
  const navDestLat = isHospitalLeg ? hospitalLat ?? pickupLat : pickupLat ?? hospitalLat
  const navDestLng = isHospitalLeg ? hospitalLng ?? pickupLng : pickupLng ?? hospitalLng

  // Passive real GPS watch + 2s poll while ONLINE (when trip GPS isn't already running its own watcher)
  useEffect(() => {
    if (!availability?.is_online || isSharingGps) return
    const stopPassive = startRealGpsWatcher(
      driverCoordsRef.current,
      (sample) => {
        setDriverCoords({ lat: sample.lat, lng: sample.lng })
        setDriverHeading(sample.heading)
        setDriverSpeedKmh(sample.speedKmh)
        setGpsAccuracy(sample.accuracyMeters)
      },
      () => {},
      2000
    )

    return () => stopPassive()
  }, [availability?.is_online, isSharingGps])

  // Initialize Leaflet map once and keep markers + follow-vehicle camera smooth (never resets user zoom)
  useEffect(() => {
    if (!mapContainerRef.current) return
    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([driverCoordsRef.current.lat, driverCoordsRef.current.lng], 15)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)

      map.on('dragstart', () => {
        setFollowVehicle(false)
      })

      selfMarkerRef.current = L.marker([driverCoordsRef.current.lat, driverCoordsRef.current.lng], {
        icon: createVehicleDirectionIcon(profile?.vehicle_reg_number || 'Ambulance', driverHeading, '#dc2626'),
        zIndexOffset: 1000,
      }).addTo(map)
      mapRef.current = map
    }

    const map = mapRef.current
    if (selfMarkerRef.current) {
      selfMarkerRef.current.setLatLng([driverCoords.lat, driverCoords.lng])
      selfMarkerRef.current.setIcon(
        createVehicleDirectionIcon(profile?.vehicle_reg_number || 'Ambulance', driverHeading, '#dc2626')
      )
    }

    if (followVehicleRef.current) {
      map.panTo([driverCoords.lat, driverCoords.lng], { animate: true })
    }
  }, [driverCoords.lat, driverCoords.lng, driverHeading, profile?.vehicle_reg_number])

  // Render booking person's Pickup marker, Hospital marker, and fit bounds ONCE per new trip/offer
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    if (pickupLat != null && pickupLng != null) {
      const addr = currentTrip?.pickup_address || activeOffer?.pickupAddress || activeOffer?.pickup_address || ''
      if (!pickupMarkerRef.current) {
        pickupMarkerRef.current = L.marker([pickupLat, pickupLng], {
          icon: createPinIcon('#d97706', pickupLabel),
          zIndexOffset: 600,
        }).addTo(map)
      } else {
        pickupMarkerRef.current.setLatLng([pickupLat, pickupLng])
        pickupMarkerRef.current.setIcon(createPinIcon('#d97706', pickupLabel))
      }
      pickupMarkerRef.current.bindPopup(`<strong>Pickup Location</strong><br/>${addr}`)
    } else if (pickupMarkerRef.current) {
      pickupMarkerRef.current.remove()
      pickupMarkerRef.current = null
    }

    if (hospitalLat != null && hospitalLng != null) {
      if (!hospitalMarkerRef.current) {
        hospitalMarkerRef.current = L.marker([hospitalLat, hospitalLng], {
          icon: createPinIcon('#087f82', hospitalLabel),
          zIndexOffset: 500,
        }).addTo(map)
      } else {
        hospitalMarkerRef.current.setLatLng([hospitalLat, hospitalLng])
        hospitalMarkerRef.current.setIcon(createPinIcon('#087f82', hospitalLabel))
      }
      hospitalMarkerRef.current.bindPopup(`<strong>${hospitalLabel}</strong>`)
    } else if (hospitalMarkerRef.current) {
      hospitalMarkerRef.current.remove()
      hospitalMarkerRef.current = null
    }

    const targetKey = currentTrip
      ? `trip:${currentTrip.id}:${isHospitalLeg ? 'hosp' : 'pickup'}`
      : activeOffer
      ? `offer:${activeOffer.offerId || activeOffer.id}`
      : 'idle'

    if (fittedTargetKeyRef.current !== targetKey && (pickupLat != null || hospitalLat != null)) {
      const pts: [number, number][] = [[driverCoordsRef.current.lat, driverCoordsRef.current.lng]]
      if (pickupLat != null && pickupLng != null) pts.push([pickupLat, pickupLng])
      if (hospitalLat != null && hospitalLng != null) pts.push([hospitalLat, hospitalLng])
      if (pts.length >= 2) {
        map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 16 })
      }
      fittedTargetKeyRef.current = targetKey
    }
  }, [currentTrip, activeOffer, pickupLat, pickupLng, pickupLabel, hospitalLat, hospitalLng, hospitalLabel, isHospitalLeg])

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

  // Detect when driver diverts onto another street and immediately promote alternate or recalculate route
  useEffect(() => {
    const current = routeInfoRef.current
    if (!current || navDestLat == null || navDestLng == null) return
    const { offRoute, promoted } = promoteAlternateRouteIfDiverted(driverCoords, current, 30)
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
  }, [driverCoords, navDestLat, navDestLng])

  const routeOriginLat = Math.round(driverCoords.lat * 10000) / 10000
  const routeOriginLng = Math.round(driverCoords.lng * 10000) / 10000
  const routeHeading = driverSpeedKmh > 3 ? Math.round(driverHeading / 15) * 15 : null

  // Fetch road-following OSRM route directions + alternate routes for active leg
  useEffect(() => {
    const map = mapRef.current
    if (!map || navDestLat == null || navDestLng == null) {
      if (routeLayerGroupRef.current) {
        routeLayerGroupRef.current.clearLayers()
      }
      routeInfoRef.current = null
      setRouteInfo(null)
      return
    }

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
  }, [navDestLat, navDestLng, routeOriginLat, routeOriginLng, routeHeading, rerouteNonce])

  useEffect(() => {
    return () => {
      if (stopGpsWatchRef.current) {
        stopGpsWatchRef.current()
        stopGpsWatchRef.current = null
      }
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
    setTakenByWinner(null)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/drv_dispatch/offers/${offerId}/accept`, {}, { headers })
      setOffers((prev) => prev.filter((o) => (o.offerId || o.id) !== offerId))
      showToast('Emergency accepted! Proceed to pickup.')
      await loadDriverHome()
    } catch (err) {
      if (
        axios.isAxiosError<{ message?: string; details?: { acceptedBy?: AcceptedDriverSummary | null } }>(err) &&
        err.response?.status === 409 &&
        err.response.data?.details?.acceptedBy
      ) {
        setOffers((prev) => prev.filter((o) => (o.offerId || o.id) !== offerId))
        setTakenByWinner({
          bookingId: offer.bookingId || offer.booking_id,
          driver: err.response.data.details.acceptedBy,
        })
      } else {
        setError(getApiError(err))
      }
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

  const handleFitFullRoute = () => {
    const map = mapRef.current
    if (!map) return
    const pts: [number, number][] = [[driverCoords.lat, driverCoords.lng]]
    if (pickupLat != null && pickupLng != null) pts.push([pickupLat, pickupLng])
    if (hospitalLat != null && hospitalLng != null) pts.push([hospitalLat, hospitalLng])
    setFollowVehicle(false)
    if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 16 })
    } else {
      map.setView([driverCoords.lat, driverCoords.lng], 16, { animate: true })
    }
  }

  const startTripGpsBroadcast = useCallback(
    async (tripId: number, silent = false) => {
      if (!silent) {
        setIsActionLoading(true)
        setError('')
      }
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const { data } = await api.post<{ ambulanceId: number; gpsIntervalMs: number }>(
          `/api/drv_dispatch/trips/${tripId}/start-gps`,
          {},
          { headers }
        )
        setIsSharingGps(true)
        setFollowVehicle(true)
        if (!silent) {
          showToast('Live device GPS active (2s sync)')
        }
        await loadDriverHome()

        let lastPostMs = 0
        const postLocation = async (lat: number, lng: number, speed: number, heading: number, force = false) => {
          const now = Date.now()
          if (!force && now - lastPostMs < 1500) return
          lastPostMs = now
          await api
            .post(
              '/api/amb_gps/location',
              { ambulanceId: data.ambulanceId, bookingId: tripId, lat, lng, speed, heading },
              { headers }
            )
            .catch(() => {})
        }

        if (stopGpsWatchRef.current) stopGpsWatchRef.current()
        if (gpsIntervalRef.current) window.clearInterval(gpsIntervalRef.current)

        stopGpsWatchRef.current = startRealGpsWatcher(
          driverCoordsRef.current,
          (sample) => {
            setDriverCoords({ lat: sample.lat, lng: sample.lng })
            setDriverHeading(sample.heading)
            setDriverSpeedKmh(sample.speedKmh)
            setGpsAccuracy(sample.accuracyMeters)
            void postLocation(sample.lat, sample.lng, sample.speedKmh, sample.heading)
          },
          (msg) => {
            if (!silent) setError(msg)
          },
          2000
        )

        const curr = driverCoordsRef.current
        void postLocation(curr.lat, curr.lng, curr.speedKmh, curr.heading, true)

        gpsIntervalRef.current = window.setInterval(() => {
          const latest = driverCoordsRef.current
          void postLocation(latest.lat, latest.lng, latest.speedKmh, latest.heading, true)
        }, 2000)
      } catch (err) {
        if (!silent) setError(getApiError(err))
      } finally {
        if (!silent) setIsActionLoading(false)
      }
    },
    [loadDriverHome, showToast]
  )

  // Auto-start 2s live GPS broadcast as soon as driver has an active trip so patient sees ambulance move immediately
  const currentTripId = currentTrip?.id || null
  useEffect(() => {
    if (!currentTripId || isSharingGps) return
    if (autoStartedTripIdRef.current === currentTripId) return
    autoStartedTripIdRef.current = currentTripId
    const id = window.setTimeout(() => {
      void startTripGpsBroadcast(currentTripId, true)
    }, 0)
    return () => window.clearTimeout(id)
  }, [currentTripId, isSharingGps, startTripGpsBroadcast])

  // Keep pending 20 km offers synced every 2s while ONLINE (new offers appear and taken offers vanish silently)
  const isVerifiedOnlineIdle = Boolean(
    availability?.is_online && profile?.verification_status === 'VERIFIED' && !currentTripId
  )
  useEffect(() => {
    if (!isVerifiedOnlineIdle) return
    const timer = window.setInterval(async () => {
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const { data } = await api.get<{ offers: DispatchOffer[] }>('/api/drv_dispatch/offers', { headers })
        setOffers(data.offers || [])
      } catch {
        // Ignore transient poll errors
      }
    }, 2000)
    return () => window.clearInterval(timer)
  }, [isVerifiedOnlineIdle])

  const handleToggleTripGps = async () => {
    if (!currentTrip) return
    if (isSharingGps) {
      if (stopGpsWatchRef.current) {
        stopGpsWatchRef.current()
        stopGpsWatchRef.current = null
      }
      if (gpsIntervalRef.current) {
        window.clearInterval(gpsIntervalRef.current)
        gpsIntervalRef.current = null
      }
      setIsSharingGps(false)
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/drv_dispatch/trips/${currentTrip.id}/stop-gps`, {}, { headers }).catch(() => {})
      showToast('GPS sharing paused')
      return
    }

    await startTripGpsBroadcast(currentTrip.id, false)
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

      {takenByWinner && (
        <section
          className="clinical-dossier-panel"
          role="status"
          style={{
            marginBottom: 18,
            padding: 16,
            borderColor: '#f59e0b',
            background: '#fffbeb',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <strong style={{ display: 'block', fontSize: 15, color: '#92400e', marginBottom: 4 }}>
                Request Already Accepted (1st-Come-1st-Serve){takenByWinner.bookingId ? ` · Booking #${takenByWinner.bookingId}` : ''}
              </strong>
              <p style={{ margin: 0, fontSize: 13.5, color: '#78350f' }}>
                Accepted by: <strong>{takenByWinner.driver.name}</strong>
                {takenByWinner.driver.vehicleNumber ? ` · Vehicle: ${takenByWinner.driver.vehicleNumber}` : ''}
                {takenByWinner.driver.vehicleType ? ` (${takenByWinner.driver.vehicleType})` : ''}
                {takenByWinner.driver.phone ? ` · Phone: ${takenByWinner.driver.phone}` : ''}
              </p>
              <small style={{ color: '#92400e' }}>You remain ONLINE and ready for the next nearby call.</small>
            </div>
            <button
              type="button"
              className="button button-small button-secondary"
              onClick={() => setTakenByWinner(null)}
            >
              Dismiss
            </button>
          </div>
        </section>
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <div>
              <strong>Live Navigation & Position Map</strong>
              <small style={{ display: 'block', fontFamily: 'monospace', color: 'var(--muted)' }}>
                {driverCoords.lat.toFixed(5)}, {driverCoords.lng.toFixed(5)}
                {driverSpeedKmh > 0 ? ` · ${driverSpeedKmh} km/h` : ''}
                {gpsAccuracy != null ? ` · ±${gpsAccuracy}m` : ''}
              </small>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`button button-small ${followVehicle ? '' : 'button-secondary'}`}
                onClick={() => {
                  setFollowVehicle((prev) => {
                    const next = !prev
                    if (next && mapRef.current) {
                      mapRef.current.panTo([driverCoords.lat, driverCoords.lng], { animate: true })
                    }
                    return next
                  })
                }}
              >
                <FiNavigation size={13} /> {followVehicle ? 'Following Vehicle' : 'Follow Vehicle'}
              </button>
              <button type="button" className="button button-small button-secondary" onClick={handleFitFullRoute}>
                Fit Route
              </button>
              {navDestLat != null && navDestLng != null && (
                <a
                  className="button button-small button-secondary"
                  href={buildGoogleMapsDirectionsUrl(navDestLat, navDestLng, driverCoords)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open Maps
                </a>
              )}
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
                    {pickupLat != null && pickupLng != null && (
                      <>
                        <br />
                        <small style={{ fontFamily: 'monospace', color: 'var(--muted)' }}>
                          GPS: {pickupLat.toFixed(5)}, {pickupLng.toFixed(5)}
                          {patientSyncedAt ? ` · Live ${new Date(patientSyncedAt).toLocaleTimeString()}` : ''}
                        </small>
                      </>
                    )}
                    <br />
                    <a href={`tel:${currentTrip.contact_phone}`} className="phone-link">
                      <FiPhoneCall size={13} /> {currentTrip.contact_phone}
                    </a>
                    {pickupLat != null && pickupLng != null && (
                      <>
                        {' · '}
                        <a
                          href={buildGoogleMapsDirectionsUrl(pickupLat, pickupLng, driverCoords)}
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
