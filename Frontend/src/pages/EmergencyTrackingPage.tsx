import { useCallback, useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheckCircle,
  FiClock,
  FiCompass,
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
import {
  createPinIcon,
  createVehicleDirectionIcon,
  fetchRoadRoute,
  promoteAlternateRouteIfDiverted,
  renderRouteLayers,
  reverseGeocodePlace,
  startRealGpsWatcher,
  type RoadRouteResult,
} from '../utils/navigation'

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

export function EmergencyTrackingPage() {
  const { bookingId } = useParams<{ bookingId: string }>()
  const { socket, isConnected } = useSocket()

  const [details, setDetails] = useState<BookingDetails | null>(null)
  const [history, setHistory] = useState<GpsPoint[]>([])
  const [eta, setEta] = useState<EtaInfo | null>(null)
  const [livePosition, setLivePosition] = useState<{
    lat: number
    lng: number
    speed?: number | null
    heading?: number | null
  } | null>(null)
  const [followVehicle, setFollowVehicle] = useState(true)
  const [shareLivePickup, setShareLivePickup] = useState(true)
  const [pickPickupOnMap, setPickPickupOnMap] = useState(false)
  const [pickupSyncedAt, setPickupSyncedAt] = useState<string>('')
  const [routeInfo, setRouteInfo] = useState<RoadRouteResult | null>(null)
  const [rerouteNonce, setRerouteNonce] = useState<number>(0)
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
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null)
  const routeInfoRef = useRef<RoadRouteResult | null>(null)
  const lastRerouteMsRef = useRef<number>(0)
  const trailPolylineRef = useRef<L.Polyline | null>(null)
  const hasFittedRef = useRef<string>('')
  const followVehicleRef = useRef<boolean>(true)
  const latestPickupRef = useRef<{ lat: number; lng: number } | null>(null)

  useEffect(() => {
    followVehicleRef.current = followVehicle
  }, [followVehicle])

  useEffect(() => {
    if (details?.booking.pickup_lat != null && details?.booking.pickup_lng != null) {
      latestPickupRef.current = {
        lat: Number(details.booking.pickup_lat),
        lng: Number(details.booking.pickup_lng),
      }
    }
  }, [details?.booking.pickup_lat, details?.booking.pickup_lng])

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
          heading: detailRes.data.latestGps.heading,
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
      setLivePosition({ lat: payload.lat, lng: payload.lng, speed: payload.speed, heading: payload.heading })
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

    const onPatientLocationUpdate = (payload: {
      bookingId?: number
      pickupLat: number
      pickupLng: number
      pickupAddress?: string
      timestamp?: string
    }) => {
      if (payload.bookingId && String(payload.bookingId) !== String(bookingId)) return
      setDetails((prev) =>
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
      if (payload.timestamp) setPickupSyncedAt(payload.timestamp)
    }

    socket.on('ambulance_location_updated', onLocationUpdate)
    socket.on('patient_location_updated', onPatientLocationUpdate)
    socket.on('emergency_booking_updated', onBookingUpdate)
    socket.on('dispatch:assigned', onDriverAssigned)
    socket.on('dispatch:reassigning', onReassigning)
    socket.on('dispatch:no_driver', onNoDriver)
    socket.on('dispatch:cancelled', onBookingUpdate)

    return () => {
      socket.emit('leave_booking', bookingId)
      socket.off('ambulance_location_updated', onLocationUpdate)
      socket.off('patient_location_updated', onPatientLocationUpdate)
      socket.off('emergency_booking_updated', onBookingUpdate)
      socket.off('dispatch:assigned', onDriverAssigned)
      socket.off('dispatch:reassigning', onReassigning)
      socket.off('dispatch:no_driver', onNoDriver)
      socket.off('dispatch:cancelled', onBookingUpdate)
    }
  }, [socket, bookingId, fetchTrackingData])

  const syncPickupLocationToServer = useCallback(
    async (lat: number, lng: number, pickupAddress?: string) => {
      if (!bookingId) return
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        await api.patch(
          `/api/eme_book/bookings/${bookingId}/pickup-location`,
          { pickupLat: lat, pickupLng: lng, ...(pickupAddress ? { pickupAddress } : {}) },
          { headers }
        )
        setDetails((prev) =>
          prev
            ? {
                ...prev,
                booking: {
                  ...prev.booking,
                  pickup_lat: lat,
                  pickup_lng: lng,
                  ...(pickupAddress ? { pickup_address: pickupAddress } : {}),
                },
              }
            : prev
        )
        setPickupSyncedAt(new Date().toISOString())
      } catch {
        // Ignore transient network errors while watching live GPS
      }
    },
    [bookingId]
  )

  const awaitingPickup =
    details != null &&
    ['REQUESTED', 'AMBULANCE_ASSIGNED', 'EN_ROUTE_PICKUP', 'ARRIVED_PICKUP'].includes(details.booking.status)

  // Continuously sync booking person's live GPS while awaiting ambulance pickup (watchPosition + 2s accuracy-filtered poll)
  useEffect(() => {
    if (!shareLivePickup || !awaitingPickup || !bookingId) return

    const stopWatch = startRealGpsWatcher(
      latestPickupRef.current,
      (sample) => {
        void syncPickupLocationToServer(sample.lat, sample.lng)
      },
      () => {},
      2000
    )

    return () => {
      stopWatch()
    }
  }, [shareLivePickup, awaitingPickup, bookingId, syncPickupLocationToServer])

  // 2-second fallback poll for driver's live GPS & ETA so patient sees ambulance movement even if Socket.IO reconnects
  const trackingStatus = details?.booking.status
  useEffect(() => {
    if (!bookingId || !trackingStatus) return
    if (['ADMITTED', 'COMPLETED', 'CANCELLED'].includes(trackingStatus)) return

    const timer = window.setInterval(async () => {
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const [detailRes, etaRes] = await Promise.all([
          api.get<BookingDetails>(`/api/eme_book/bookings/${bookingId}`, { headers }),
          api.get<EtaInfo>(`/api/amb_gps/eta/${bookingId}`, { headers }),
        ])
        setDetails((prev) =>
          prev
            ? {
                ...detailRes.data,
                booking: {
                  ...detailRes.data.booking,
                  // Preserve newer local pickup coords if patient just moved locally
                  pickup_lat: prev.booking.pickup_lat ?? detailRes.data.booking.pickup_lat,
                  pickup_lng: prev.booking.pickup_lng ?? detailRes.data.booking.pickup_lng,
                },
              }
            : detailRes.data
        )
        setEta(etaRes.data)
        if (detailRes.data.latestGps) {
          setLivePosition({
            lat: detailRes.data.latestGps.lat,
            lng: detailRes.data.latestGps.lng,
            speed: detailRes.data.latestGps.speed,
            heading: detailRes.data.latestGps.heading,
          })
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 2000)

    return () => window.clearInterval(timer)
  }, [bookingId, trackingStatus])

  const handleSyncMyLocationNow = () => {
    if (!('geolocation' in navigator)) {
      setError('Geolocation is not supported in this browser.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6))
        const lng = Number(pos.coords.longitude.toFixed(6))
        void syncPickupLocationToServer(lat, lng)
      },
      () => {
        setError('Unable to read GPS location. Allow location permission in browser settings.')
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  // Allow patient to click on the tracking map or drag Pickup pin when "Choose on Map" is active
  const pickPickupOnMapRef = useRef<boolean>(false)
  useEffect(() => {
    pickPickupOnMapRef.current = pickPickupOnMap
  }, [pickPickupOnMap])

  useEffect(() => {
    const map = mapRef.current
    const pickupMarker = pickupMarkerRef.current
    if (!map || !pickupMarker) return

    if (pickPickupOnMap && awaitingPickup) {
      pickupMarker.dragging?.enable()
    } else {
      pickupMarker.dragging?.disable()
    }

    const applyPickedPoint = async (lat: number, lng: number) => {
      const nextLat = Number(lat.toFixed(6))
      const nextLng = Number(lng.toFixed(6))
      setShareLivePickup(false)
      const resolvedAddr = await reverseGeocodePlace(nextLat, nextLng)
      await syncPickupLocationToServer(nextLat, nextLng, resolvedAddr || undefined)
    }

    const onMapClick = (ev: L.LeafletMouseEvent) => {
      if (!pickPickupOnMapRef.current) return
      void applyPickedPoint(ev.latlng.lat, ev.latlng.lng)
    }

    const onMarkerDragEnd = () => {
      if (!pickPickupOnMapRef.current) return
      const pos = pickupMarker.getLatLng()
      void applyPickedPoint(pos.lat, pos.lng)
    }

    map.on('click', onMapClick)
    pickupMarker.on('dragend', onMarkerDragEnd)

    return () => {
      map.off('click', onMapClick)
      pickupMarker.off('dragend', onMarkerDragEnd)
    }
  }, [pickPickupOnMap, awaitingPickup, syncPickupLocationToServer, details?.booking.id])

  // Initialize Leaflet map once and keep markers + follow-vehicle camera smooth (never resets user zoom)
  useEffect(() => {
    if (!mapContainerRef.current || !details) return

    const pickupLat = Number(details.booking.pickup_lat ?? details.hospital?.latitude ?? 23.5204)
    const pickupLng = Number(details.booking.pickup_lng ?? details.hospital?.longitude ?? 87.3119)
    const hospLat = Number(details.hospital?.latitude ?? pickupLat)
    const hospLng = Number(details.hospital?.longitude ?? pickupLng)
    const ambLat = livePosition?.lat ?? Number(details.ambulance?.current_latitude ?? hospLat)
    const ambLng = livePosition?.lng ?? Number(details.ambulance?.current_longitude ?? hospLng)
    const heading = Number(livePosition?.heading ?? 0)

    if (!mapRef.current) {
      const map = L.map(mapContainerRef.current).setView([ambLat, ambLng], 15)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)
      map.on('dragstart', () => {
        setFollowVehicle(false)
      })
      mapRef.current = map
    }

    const map = mapRef.current

    if (!pickupMarkerRef.current) {
      pickupMarkerRef.current = L.marker([pickupLat, pickupLng], {
        icon: createPinIcon('#d97706', 'Pickup'),
        draggable: true,
        zIndexOffset: 600,
      })
        .addTo(map)
        .bindPopup(`<strong>Pickup Location</strong><br/>${details.booking.pickup_address}`)
      if (!pickPickupOnMapRef.current) {
        pickupMarkerRef.current.dragging?.disable()
      }
    } else {
      pickupMarkerRef.current.setLatLng([pickupLat, pickupLng])
    }

    if (!hospitalMarkerRef.current && details.hospital) {
      hospitalMarkerRef.current = L.marker([hospLat, hospLng], {
        icon: createPinIcon('#087f82', details.hospital.hospital_name),
        zIndexOffset: 500,
      })
        .addTo(map)
        .bindPopup(`<strong>${details.hospital.hospital_name}</strong><br/>${details.hospital.address}`)
    } else if (hospitalMarkerRef.current && details.hospital) {
      hospitalMarkerRef.current.setLatLng([hospLat, hospLng])
    }

    if (details.ambulance) {
      if (!ambMarkerRef.current) {
        ambMarkerRef.current = L.marker([ambLat, ambLng], {
          icon: createVehicleDirectionIcon(`Ambulance ${details.ambulance.vehicle_number}`, heading, '#dc2626'),
          zIndexOffset: 1000,
        })
          .addTo(map)
          .bindPopup(`<strong>${details.ambulance.vehicle_number}</strong><br/>Type: ${details.ambulance.type.toUpperCase()}`)
      } else {
        ambMarkerRef.current.setLatLng([ambLat, ambLng])
        ambMarkerRef.current.setIcon(
          createVehicleDirectionIcon(`Ambulance ${details.ambulance.vehicle_number}`, heading, '#dc2626')
        )
      }

      if (followVehicleRef.current && livePosition) {
        map.panTo([ambLat, ambLng], { animate: true })
      }
    }

    const trailCoords: L.LatLngExpression[] = history.map((pt) => [pt.lat, pt.lng])
    if (trailCoords.length >= 2) {
      if (!trailPolylineRef.current) {
        trailPolylineRef.current = L.polyline(trailCoords, { color: '#dc2626', weight: 3, opacity: 0.55 }).addTo(map)
      } else {
        trailPolylineRef.current.setLatLngs(trailCoords)
      }
    }

    const fitKey = `${details.booking.id}:${details.ambulance?.id || 'none'}`
    if (hasFittedRef.current !== fitKey) {
      const bounds = L.latLngBounds([
        [pickupLat, pickupLng],
        [hospLat, hospLng],
        [ambLat, ambLng],
      ])
      map.fitBounds(bounds.pad(0.25), { maxZoom: 15 })
      hasFittedRef.current = fitKey
    }
  }, [details, livePosition, history])

  useEffect(() => {
    routeInfoRef.current = routeInfo
  }, [routeInfo])

  // Detect ambulance diversion off active route and immediately promote alternate or recalculate route
  useEffect(() => {
    const current = routeInfoRef.current
    if (!current || !livePosition) return
    const { offRoute, promoted } = promoteAlternateRouteIfDiverted(
      { lat: livePosition.lat, lng: livePosition.lng },
      current,
      30
    )
    if (!offRoute) return

    if (promoted) {
      const id = window.setTimeout(() => {
        routeInfoRef.current = promoted
        setRouteInfo(promoted)
        if (routeLayerGroupRef.current) {
          renderRouteLayers(routeLayerGroupRef.current, promoted, '#087f82')
        }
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
  }, [livePosition])

  const routeAmbLat =
    Math.round(
      (livePosition?.lat ?? Number(details?.ambulance?.current_latitude ?? details?.hospital?.latitude ?? 0)) * 10000
    ) / 10000
  const routeAmbLng =
    Math.round(
      (livePosition?.lng ?? Number(details?.ambulance?.current_longitude ?? details?.hospital?.longitude ?? 0)) * 10000
    ) / 10000
  const routeAmbHeading =
    livePosition?.speed && livePosition.speed > 3 && livePosition.heading != null
      ? Math.round(livePosition.heading / 15) * 15
      : null

  // Real OSRM road route + alternate routes for active ambulance leg
  useEffect(() => {
    const map = mapRef.current
    if (!map || !details) return
    if (!routeLayerGroupRef.current) {
      routeLayerGroupRef.current = L.layerGroup().addTo(map)
    }
    const pickupLat = Number(details.booking.pickup_lat ?? details.hospital?.latitude ?? 23.5204)
    const pickupLng = Number(details.booking.pickup_lng ?? details.hospital?.longitude ?? 87.3119)
    const hospLat = Number(details.hospital?.latitude ?? pickupLat)
    const hospLng = Number(details.hospital?.longitude ?? pickupLng)
    const isHospitalLeg = ['ARRIVED_PICKUP', 'EN_ROUTE_HOSPITAL', 'ARRIVED_HOSPITAL'].includes(details.booking.status)
    const destLat = isHospitalLeg ? hospLat : pickupLat
    const destLng = isHospitalLeg ? hospLng : pickupLng

    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      const route = await fetchRoadRoute(
        [
          { lat: routeAmbLat, lng: routeAmbLng },
          { lat: destLat, lng: destLng },
        ],
        controller.signal,
        routeAmbHeading
      )
      if (controller.signal.aborted || !mapRef.current) return
      const enriched: RoadRouteResult =
        rerouteNonce > 0 ? { ...route, reroutedAt: new Date().toISOString() } : route
      routeInfoRef.current = enriched
      setRouteInfo(enriched)
      if (routeLayerGroupRef.current) {
        renderRouteLayers(routeLayerGroupRef.current, enriched, '#087f82')
      }
    }, rerouteNonce > 0 ? 50 : 300)

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [details, routeAmbLat, routeAmbLng, routeAmbHeading, rerouteNonce])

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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <div>
                  <strong style={{ fontSize: 15, color: 'var(--ink)' }}>Live Ambulance & Route Map</strong>
                  {livePosition && (
                    <small style={{ display: 'block', color: 'var(--muted)', fontFamily: 'monospace' }}>
                      {livePosition.lat.toFixed(5)}, {livePosition.lng.toFixed(5)}
                      {livePosition.speed ? ` · ${livePosition.speed} km/h` : ''}
                      {routeInfo?.distanceKm != null ? ` · Road: ${routeInfo.distanceKm} km (~${routeInfo.durationMin} min)` : ''}
                    </small>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`button button-small ${followVehicle ? '' : 'button-secondary'}`}
                    onClick={() => {
                      setFollowVehicle((prev) => {
                        const next = !prev
                        if (next && mapRef.current && livePosition) {
                          mapRef.current.panTo([livePosition.lat, livePosition.lng], { animate: true })
                        }
                        return next
                      })
                    }}
                  >
                    <FiNavigation size={13} /> {followVehicle ? 'Following Ambulance' : 'Follow Ambulance'}
                  </button>
                  {awaitingPickup && (
                    <button
                      type="button"
                      className={`button button-small ${shareLivePickup ? '' : 'button-secondary'}`}
                      onClick={() => setShareLivePickup((prev) => !prev)}
                      title="Continuously send your live GPS location to the ambulance driver"
                    >
                      <FiCompass size={13} /> {shareLivePickup ? 'Sharing My Live GPS' : 'Share My Live GPS'}
                    </button>
                  )}
                  {awaitingPickup && (
                    <button
                      type="button"
                      className="button button-small button-secondary"
                      onClick={handleSyncMyLocationNow}
                    >
                      <FiMapPin size={13} /> Update My Pin
                    </button>
                  )}
                  {awaitingPickup && (
                    <button
                      type="button"
                      className={`button button-small ${pickPickupOnMap ? '' : 'button-secondary'}`}
                      onClick={() => setPickPickupOnMap((prev) => !prev)}
                    >
                      <FiMapPin size={13} /> {pickPickupOnMap ? 'Done Picking on Map' : 'Choose on Map'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-small button-secondary"
                    onClick={() => {
                      if (!mapRef.current || !details) return
                      const pLat = Number(details.booking.pickup_lat ?? details.hospital?.latitude ?? 23.5204)
                      const pLng = Number(details.booking.pickup_lng ?? details.hospital?.longitude ?? 87.3119)
                      const hLat = Number(details.hospital?.latitude ?? pLat)
                      const hLng = Number(details.hospital?.longitude ?? pLng)
                      const aLat = livePosition?.lat ?? Number(details.ambulance?.current_latitude ?? hLat)
                      const aLng = livePosition?.lng ?? Number(details.ambulance?.current_longitude ?? hLng)
                      setFollowVehicle(false)
                      mapRef.current.fitBounds(L.latLngBounds([[pLat, pLng], [hLat, hLng], [aLat, aLng]]).pad(0.25), { maxZoom: 15 })
                    }}
                  >
                    Fit Route
                  </button>
                </div>
              </div>
              {pickPickupOnMap && awaitingPickup && (
                <div className="form-alert success" style={{ marginBottom: 10, padding: '8px 12px', fontSize: 13 }}>
                  <FiMapPin size={14} /> Click anywhere on the map or drag the orange <strong>Pickup</strong> pin to set your convenient pickup location for the driver.
                </div>
              )}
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
                    {details.booking.pickup_lat != null && details.booking.pickup_lng != null && (
                      <>
                        <br />
                        <small style={{ fontFamily: 'monospace', color: 'var(--muted)' }}>
                          Pickup GPS: {Number(details.booking.pickup_lat).toFixed(5)},{' '}
                          {Number(details.booking.pickup_lng).toFixed(5)}
                          {pickupSyncedAt ? ` (Synced ${new Date(pickupSyncedAt).toLocaleTimeString()})` : ''}
                        </small>
                      </>
                    )}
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
