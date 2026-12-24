import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiArrowRight,
  FiCheck,
  FiClock,
  FiCompass,
  FiHome,
  FiMapPin,
  FiNavigation,
  FiPhone,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiTruck,
  FiX,
} from 'react-icons/fi'
import { Link, useNavigate } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'
import {
  createPinIcon,
  reverseGeocodePlace,
  searchMapPlaces,
  type PlaceSearchResult,
} from '../utils/navigation'

type BedPool = {
  id: number
  hospital_id: number
  bed_type: 'GENERAL' | 'ICU' | 'EMERGENCY' | 'OXYGEN'
  total_count: number
  available_count: number
  reserved_count: number
  occupied_count: number
  status: string
}

type EmergencyHospital = {
  id: number
  hospital_name: string
  address: string
  city: string
  phone_no: string
  latitude: number | string
  longitude: number | string
  distanceKm: number | null
  beds: BedPool[]
  bedSummary: {
    totalAvailable: number
    totalReserved: number
    totalOccupied: number
  }
}

type MyEmergencyBooking = {
  id: number
  patient_name: string
  emergency_type: string
  bed_type: string
  status: string
  hospital_name?: string
  vehicle_number?: string
  created_at: string
}

const BED_TYPES: Array<{ value: 'EMERGENCY' | 'ICU' | 'OXYGEN' | 'GENERAL'; label: string }> = [
  { value: 'EMERGENCY', label: 'Emergency Bay' },
  { value: 'ICU', label: 'ICU Intensive Care' },
  { value: 'OXYGEN', label: 'Oxygen Support Bed' },
  { value: 'GENERAL', label: 'General IPD Ward' },
]

export function EmergencyBookingPage() {
  const { user } = useAuth()
  const navigate = useNavigate()

  const [hospitals, setHospitals] = useState<EmergencyHospital[]>([])
  const [myBookings, setMyBookings] = useState<MyEmergencyBooking[]>([])
  const [selectedHospital, setSelectedHospital] = useState<EmergencyHospital | null>(null)
  const [selectedBedType, setSelectedBedType] = useState<'GENERAL' | 'ICU' | 'EMERGENCY' | 'OXYGEN'>('EMERGENCY')
  const [onlyAvailable, setOnlyAvailable] = useState(true)

  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number }>({
    lat: 23.5204,
    lng: 87.3119,
  })
  const [hasGpsFix, setHasGpsFix] = useState(false)
  const [locating, setLocating] = useState(false)
  const [isMapPickerOpen, setIsMapPickerOpen] = useState(false)
  const [draftCoords, setDraftCoords] = useState<{ lat: number; lng: number }>({
    lat: 23.5204,
    lng: 87.3119,
  })
  const [draftAddress, setDraftAddress] = useState('')
  const [isResolvingDraftAddr, setIsResolvingDraftAddr] = useState(false)
  const [placeQuery, setPlaceQuery] = useState('')
  const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([])
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false)

  const pickupMapContainerRef = useRef<HTMLDivElement | null>(null)
  const pickupMapRef = useRef<L.Map | null>(null)
  const pickupMarkerRef = useRef<L.Marker | null>(null)
  const pickerMapContainerRef = useRef<HTMLDivElement | null>(null)
  const pickerMapRef = useRef<L.Map | null>(null)
  const pickerMarkerRef = useRef<L.Marker | null>(null)
  const pickerHospitalLayerRef = useRef<L.LayerGroup | null>(null)

  // Pre-admission emergency form fields
  const [patientName, setPatientName] = useState(user?.name || '')
  const [age, setAge] = useState('')
  const [gender, setGender] = useState('male')
  const [contactPhone, setContactPhone] = useState('')
  const [emergencyType, setEmergencyType] = useState('Cardiac / Chest Pain')
  const [symptoms, setSymptoms] = useState('')
  const [pickupAddress, setPickupAddress] = useState('')
  const [ambulanceType, setAmbulanceType] = useState<'BASIC' | 'ADVANCED' | 'ICU'>('ADVANCED')
  const [notes, setNotes] = useState('')
  const [linkSelfPatient, setLinkSelfPatient] = useState(true)

  const [isLoadingHospitals, setIsLoadingHospitals] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  const fetchHospitalsAndBookings = useCallback(async () => {
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const [hospRes, bookRes] = await Promise.allSettled([
        api.get<{ hospitals: EmergencyHospital[] }>(
          `/api/eme_book/hospitals?lat=${userCoords.lat}&lng=${userCoords.lng}&bedType=${selectedBedType}&available=${onlyAvailable}`
        ),
        api.get<{ bookings: MyEmergencyBooking[] }>('/api/eme_book/bookings', { headers }),
      ])

      setError('')
      if (hospRes.status === 'fulfilled') {
        const list = hospRes.value.data.hospitals || []
        setHospitals(list)
        setSelectedHospital((prev) => {
          if (prev) {
            const match = list.find((h) => h.id === prev.id)
            if (match) return match
          }
          return list[0] || null
        })
      } else {
        setError(getApiError(hospRes.reason))
      }

      if (bookRes.status === 'fulfilled') {
        setMyBookings(bookRes.value.data.bookings || [])
      }
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsLoadingHospitals(false)
    }
  }, [userCoords.lat, userCoords.lng, selectedBedType, onlyAvailable])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void fetchHospitalsAndBookings()
    }, 0)
    return () => window.clearTimeout(id)
  }, [fetchHospitalsAndBookings])

  const handleDetectLocation = useCallback((silent = false) => {
    if (!('geolocation' in navigator)) {
      if (!silent) setError('Geolocation is not supported in this browser.')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6))
        const nextLng = Number(pos.coords.longitude.toFixed(6))
        setUserCoords({ lat: nextLat, lng: nextLng })
        setHasGpsFix(true)
        setPickupAddress((prev) =>
          prev.trim() ? prev : `GPS Location (${nextLat.toFixed(4)}, ${nextLng.toFixed(4)})`
        )
        setLocating(false)
      },
      () => {
        setLocating(false)
        if (!silent) {
          setError('Unable to access GPS coordinates. Drag the pickup pin on the map or enter coordinates manually.')
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
    )
  }, [])

  // Auto-detect booking person's GPS location on page open so driver gets real pickup coordinates
  useEffect(() => {
    const id = window.setTimeout(() => {
      handleDetectLocation(true)
    }, 0)
    return () => window.clearTimeout(id)
  }, [handleDetectLocation])

  // Interactive mini-map so the booking person can verify or adjust exact pickup pin
  useEffect(() => {
    if (!pickupMapContainerRef.current) return
    if (!pickupMapRef.current) {
      const map = L.map(pickupMapContainerRef.current).setView([userCoords.lat, userCoords.lng], 15)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)

      const marker = L.marker([userCoords.lat, userCoords.lng], {
        icon: createPinIcon('#d97706', 'Pickup Pin (Drag)'),
        draggable: true,
      }).addTo(map)

      marker.on('dragend', () => {
        const pos = marker.getLatLng()
        setUserCoords({ lat: Number(pos.lat.toFixed(6)), lng: Number(pos.lng.toFixed(6)) })
        setHasGpsFix(true)
      })

      map.on('click', (ev: L.LeafletMouseEvent) => {
        setUserCoords({ lat: Number(ev.latlng.lat.toFixed(6)), lng: Number(ev.latlng.lng.toFixed(6)) })
        setHasGpsFix(true)
      })

      pickupMarkerRef.current = marker
      pickupMapRef.current = map
    } else {
      pickupMarkerRef.current?.setLatLng([userCoords.lat, userCoords.lng])
      pickupMapRef.current.panTo([userCoords.lat, userCoords.lng], { animate: true })
    }
  }, [userCoords.lat, userCoords.lng])

  useEffect(() => {
    return () => {
      if (pickupMapRef.current) {
        pickupMapRef.current.remove()
        pickupMapRef.current = null
      }
      if (pickerMapRef.current) {
        pickerMapRef.current.remove()
        pickerMapRef.current = null
      }
    }
  }, [])

  const openMapPicker = () => {
    setDraftCoords({ lat: userCoords.lat, lng: userCoords.lng })
    setDraftAddress(pickupAddress)
    setPlaceResults([])
    setIsMapPickerOpen(true)
  }

  // Resolve readable street/area name whenever draftCoords change inside the Map Picker modal
  useEffect(() => {
    if (!isMapPickerOpen) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setIsResolvingDraftAddr(true)
      const label = await reverseGeocodePlace(draftCoords.lat, draftCoords.lng, controller.signal)
      if (!controller.signal.aborted) {
        if (label) setDraftAddress(label)
        setIsResolvingDraftAddr(false)
      }
    }, 300)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [isMapPickerOpen, draftCoords.lat, draftCoords.lng])

  // Initialize & sync the full interactive Location Picker Map inside modal
  useEffect(() => {
    if (!isMapPickerOpen || !pickerMapContainerRef.current) return
    if (!pickerMapRef.current) {
      const map = L.map(pickerMapContainerRef.current).setView([draftCoords.lat, draftCoords.lng], 15)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map)

      const hospLayer = L.layerGroup().addTo(map)
      pickerHospitalLayerRef.current = hospLayer

      const marker = L.marker([draftCoords.lat, draftCoords.lng], {
        icon: createPinIcon('#d97706', 'Your Pickup Location'),
        draggable: true,
        zIndexOffset: 1000,
      }).addTo(map)

      marker.on('dragend', () => {
        const pos = marker.getLatLng()
        setDraftCoords({ lat: Number(pos.lat.toFixed(6)), lng: Number(pos.lng.toFixed(6)) })
      })

      map.on('click', (ev: L.LeafletMouseEvent) => {
        setDraftCoords({ lat: Number(ev.latlng.lat.toFixed(6)), lng: Number(ev.latlng.lng.toFixed(6)) })
      })

      pickerMarkerRef.current = marker
      pickerMapRef.current = map
      window.setTimeout(() => map.invalidateSize(), 80)
    } else {
      pickerMarkerRef.current?.setLatLng([draftCoords.lat, draftCoords.lng])
      pickerMapRef.current.panTo([draftCoords.lat, draftCoords.lng], { animate: true })
    }

    if (pickerHospitalLayerRef.current) {
      pickerHospitalLayerRef.current.clearLayers()
      hospitals.forEach((h) => {
        const hLat = Number(h.latitude)
        const hLng = Number(h.longitude)
        if (Number.isFinite(hLat) && Number.isFinite(hLng)) {
          L.marker([hLat, hLng], {
            icon: createPinIcon('#087f82', h.hospital_name),
            zIndexOffset: 300,
          })
            .bindPopup(`<strong>${h.hospital_name}</strong><br/>${h.address}`)
            .addTo(pickerHospitalLayerRef.current!)
        }
      })
    }
  }, [isMapPickerOpen, draftCoords.lat, draftCoords.lng, hospitals])

  // Clean up modal Leaflet instance when modal closes
  useEffect(() => {
    if (isMapPickerOpen) return
    if (pickerMapRef.current) {
      pickerMapRef.current.remove()
      pickerMapRef.current = null
      pickerMarkerRef.current = null
      pickerHospitalLayerRef.current = null
    }
  }, [isMapPickerOpen])

  const handleSearchPlace = async (e?: FormEvent) => {
    if (e) e.preventDefault()
    if (placeQuery.trim().length < 2) return
    setIsSearchingPlaces(true)
    const results = await searchMapPlaces(placeQuery)
    setPlaceResults(results)
    setIsSearchingPlaces(false)
  }

  const handleConfirmMapLocation = () => {
    setUserCoords({ lat: draftCoords.lat, lng: draftCoords.lng })
    setHasGpsFix(true)
    if (draftAddress.trim()) {
      setPickupAddress(draftAddress.trim())
    } else if (!pickupAddress.trim()) {
      setPickupAddress(`Pinned Location (${draftCoords.lat.toFixed(4)}, ${draftCoords.lng.toFixed(4)})`)
    }
    setIsMapPickerOpen(false)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedHospital) {
      setError('Please select a hospital with available beds first.')
      return
    }

    setError('')
    setIsSubmitting(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.post<{ booking: { id: number } }>(
        '/api/eme_book/book',
        {
          patientName,
          age: age ? Number(age) : null,
          gender,
          contactPhone,
          emergencyType,
          symptoms,
          pickupAddress,
          pickupLat: userCoords.lat,
          pickupLng: userCoords.lng,
          hospitalId: selectedHospital.id,
          bedType: selectedBedType,
          ambulanceType,
          requestAmbulance: true,
          linkSelfPatient,
          notes,
        },
        { headers }
      )

      navigate(`/emergency/track/${data.booking.id}`)
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="app-main">
      <Link className="text-link" to="/dashboard" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to dashboard
      </Link>

      <div className="doctor-dashboard-header">
        <div>
          <div className="eyebrow" style={{ color: '#c53030' }}>
            <span className="eyebrow-dot" style={{ background: '#e53e3e' }} /> 24/7 Emergency & IPD Pre-Admission
          </div>
          <h1>Emergency Ambulance & Bed Reservation</h1>
          <p>
            Select a hospital with live IPD bed availability, dispatch an ambulance, and complete pre-arrival admission.
          </p>
        </div>

        <div className="doctor-header-controls">
          <button
            type="button"
            className="button button-small"
            onClick={openMapPicker}
          >
            <FiMapPin size={15} /> Choose Location on Map
          </button>
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => handleDetectLocation(false)}
            disabled={locating}
          >
            <FiCompass size={15} /> {locating ? 'Locating...' : 'Use My GPS Location'}
          </button>
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => void fetchHospitalsAndBookings()}
            disabled={isLoadingHospitals}
          >
            <FiRefreshCw size={15} className={isLoadingHospitals ? 'spin' : ''} /> Refresh Live Beds
          </button>
        </div>
      </div>

      {error && (
        <div className="form-alert" role="alert" style={{ marginBottom: 18 }}>
          <FiAlertCircle size={16} /> {error}
        </div>
      )}

      {/* Existing Active Emergency Bookings Shortcut */}
      {myBookings.length > 0 && (
        <section className="emergency-recent-strip">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <strong style={{ fontSize: 14, color: 'var(--ink)' }}>
              <FiClock size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              Your Recent Emergency Bookings
            </strong>
          </div>
          <div className="recent-booking-pills">
            {myBookings.slice(0, 4).map((b) => (
              <Link key={b.id} to={`/emergency/track/${b.id}`} className="recent-booking-chip">
                <span>
                  <strong>#{b.id}</strong> · {b.patient_name} ({b.bed_type}) ·{' '}
                  <em style={{ fontStyle: 'normal', color: 'var(--teal-dark)', fontWeight: 700 }}>{b.status}</em>
                </span>
                <FiNavigation size={14} />
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Bed Type Filter Selector */}
      <div className="doctor-control-bar" style={{ marginBottom: 22 }}>
        <div className="filter-pill-group">
          {BED_TYPES.map((bt) => (
            <button
              key={bt.value}
              type="button"
              className={`pill-btn ${selectedBedType === bt.value ? 'active' : ''}`}
              onClick={() => setSelectedBedType(bt.value)}
            >
              {bt.label}
            </button>
          ))}
        </div>

        <label className="check-row" style={{ margin: 0, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={onlyAvailable}
            onChange={(e) => setOnlyAvailable(e.target.checked)}
          />
          <span style={{ fontSize: 13, fontWeight: 600 }}>Only show hospitals with available {selectedBedType} beds</span>
        </label>
      </div>

      <div className="doctor-layout-grid">
        {/* Left: Live Hospital Bed Availability Selector */}
        <section className="patient-cards-list">
          <h2 style={{ margin: '0 0 6px', fontSize: 18, fontFamily: 'Manrope, sans-serif' }}>
            1. Select Hospital ({hospitals.length} matched)
          </h2>

          {hospitals.map((h) => {
            const isSelected = selectedHospital?.id === h.id
            const targetBed = h.beds.find((b) => b.bed_type === selectedBedType)

            return (
              <div
                key={h.id}
                role="button"
                tabIndex={0}
                className={`patient-queue-card ${isSelected ? 'selected' : ''}`}
                onClick={() => setSelectedHospital(h)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setSelectedHospital(h)
                }}
              >
                <div className="patient-card-header">
                  <div>
                    <h3 className="patient-card-name">
                      <FiHome size={16} style={{ marginRight: 6, color: 'var(--teal)' }} />
                      {h.hospital_name}
                    </h3>
                    <span className="patient-card-sub">
                      <FiMapPin size={12} style={{ marginRight: 4 }} />
                      {h.address}, {h.city} · <FiPhone size={11} /> {h.phone_no}
                    </span>
                  </div>

                  {h.distanceKm != null && (
                    <span className="queue-pill queue-waiting">{h.distanceKm} km away</span>
                  )}
                </div>

                <div className="bed-grid-mini">
                  {h.beds.map((bed) => (
                    <div
                      key={bed.id}
                      className={`bed-chip ${bed.bed_type === selectedBedType ? 'highlight' : ''} ${
                        bed.available_count === 0 ? 'empty' : ''
                      }`}
                    >
                      <span>{bed.bed_type}</span>
                      <strong>
                        {bed.available_count} / {bed.total_count}
                      </strong>
                    </div>
                  ))}
                </div>

                <div className="patient-card-actions">
                  <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                    {targetBed
                      ? `${targetBed.available_count} ${selectedBedType} bed(s) ready · ${targetBed.reserved_count} reserved`
                      : `No ${selectedBedType} bed pool`}
                  </span>
                  <button
                    type="button"
                    className={`small-action-btn ${isSelected ? 'primary' : ''}`}
                    style={{ marginLeft: 'auto' }}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSelectedHospital(h)
                    }}
                  >
                    {isSelected ? (
                      <>
                        <FiCheck size={13} /> Selected Hospital
                      </>
                    ) : (
                      'Select Hospital'
                    )}
                  </button>
                </div>
              </div>
            )
          })}

          {!isLoadingHospitals && hospitals.length === 0 && (
            <div className="empty-state-box">
              <FiHome size={28} />
              <p>No hospitals currently have available {selectedBedType} beds.</p>
            </div>
          )}
        </section>

        {/* Right: Emergency Dispatch & Pre-Arrival IPD Form */}
        <section className="clinical-dossier-panel">
          <div className="form-heading" style={{ marginBottom: 16 }}>
            <div>
              <h2 style={{ margin: '0 0 4px', fontFamily: 'Manrope, sans-serif', fontSize: 20 }}>
                2. Pre-Arrival Emergency Form
              </h2>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                {selectedHospital
                  ? `Reserving 1 ${selectedBedType} bed at ${selectedHospital.hospital_name}`
                  : 'Select a hospital on the left to reserve a bed'}
              </p>
            </div>
            <span className="role-badge-pill">
              <FiShield size={14} /> Atomic Lock
            </span>
          </div>

          <form className="form-stack" onSubmit={handleSubmit}>
            <div className="role-category-pills" style={{ marginBottom: 6 }}>
              <button
                type="button"
                className={`category-pill ${linkSelfPatient ? 'active' : ''}`}
                onClick={() => {
                  setLinkSelfPatient(true)
                  setPatientName(user?.name || '')
                }}
              >
                Booking for Myself
              </button>
              <button
                type="button"
                className={`category-pill ${!linkSelfPatient ? 'active' : ''}`}
                onClick={() => {
                  setLinkSelfPatient(false)
                  setPatientName('')
                }}
              >
                Booking for Someone Else
              </button>
            </div>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="eme-patient-name">Patient Name *</label>
                <input
                  id="eme-patient-name"
                  type="text"
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="eme-phone">Contact Phone *</label>
                <input
                  id="eme-phone"
                  type="tel"
                  placeholder="+91 9876543210"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="eme-age">Age</label>
                <input
                  id="eme-age"
                  type="number"
                  min={0}
                  max={130}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="eme-gender">Gender</label>
                <select id="eme-gender" value={gender} onChange={(e) => setGender(e.target.value)}>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="others">Other</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="eme-type">Emergency Type *</label>
                <select
                  id="eme-type"
                  value={emergencyType}
                  onChange={(e) => setEmergencyType(e.target.value)}
                  required
                >
                  <option value="Cardiac / Chest Pain">Cardiac / Chest Pain</option>
                  <option value="Road Trauma / Accident">Road Trauma / Accident</option>
                  <option value="Stroke / Neurological">Stroke / Neurological</option>
                  <option value="Respiratory Distress">Respiratory Distress</option>
                  <option value="Burn / Critical Injury">Burn / Critical Injury</option>
                  <option value="Other Medical Emergency">Other Medical Emergency</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="eme-amb-type">Ambulance Type</label>
                <select
                  id="eme-amb-type"
                  value={ambulanceType}
                  onChange={(e) => setAmbulanceType(e.target.value as 'BASIC' | 'ADVANCED' | 'ICU')}
                >
                  <option value="BASIC">Basic Life Support (BLS)</option>
                  <option value="ADVANCED">Advanced Life Support (ALS)</option>
                  <option value="ICU">Mobile ICU (MICU)</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="eme-pickup">Pickup Address *</label>
              <input
                id="eme-pickup"
                type="text"
                placeholder="Street, landmark, city..."
                value={pickupAddress}
                onChange={(e) => setPickupAddress(e.target.value)}
                required
              />
            </div>

            <div className="field-grid">
              <div className="field">
                <label htmlFor="eme-lat">Pickup Latitude</label>
                <input
                  id="eme-lat"
                  type="number"
                  step="0.000001"
                  value={userCoords.lat}
                  onChange={(e) => setUserCoords((c) => ({ ...c, lat: Number(e.target.value) }))}
                />
              </div>
              <div className="field">
                <label htmlFor="eme-lng">Pickup Longitude</label>
                <input
                  id="eme-lng"
                  type="number"
                  step="0.000001"
                  value={userCoords.lng}
                  onChange={(e) => setUserCoords((c) => ({ ...c, lng: Number(e.target.value) }))}
                />
              </div>
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                <label style={{ margin: 0 }}>
                  Confirm Exact Pickup Location ({hasGpsFix ? 'GPS / Map Selected' : 'Click map or drag pin'})
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="button button-small"
                    onClick={openMapPicker}
                  >
                    <FiMapPin size={13} /> Choose on Map
                  </button>
                  <button
                    type="button"
                    className="button button-small button-secondary"
                    onClick={() => handleDetectLocation(false)}
                    disabled={locating}
                  >
                    <FiCompass size={13} /> {locating ? 'Locating...' : 'Detect GPS'}
                  </button>
                </div>
              </div>
              <div
                ref={pickupMapContainerRef}
                style={{ width: '100%', height: 210, borderRadius: 12, border: '1px solid var(--line)' }}
              />
            </div>

            <div className="field">
              <label htmlFor="eme-symptoms">Presenting Symptoms & Vitals</label>
              <textarea
                id="eme-symptoms"
                placeholder="Consciousness, bleeding, SpO2, allergies, ongoing medications..."
                value={symptoms}
                onChange={(e) => setSymptoms(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="eme-notes">Pre-Admission Notes for IPD Desk</label>
              <input
                id="eme-notes"
                type="text"
                placeholder="Any special preparation (ventilator, blood type, wheelchair)..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="check-row">
              <input
                id="link-self-patient"
                type="checkbox"
                checked={linkSelfPatient}
                onChange={(e) => setLinkSelfPatient(e.target.checked)}
              />
              <label htmlFor="link-self-patient">Link to my existing Carebridge patient profile (if registered)</label>
            </div>

            <button
              className="button button-danger"
              type="submit"
              disabled={isSubmitting || !selectedHospital}
              style={{ width: '100%' }}
            >
              <FiTruck size={16} />
              {isSubmitting
                ? 'Reserving Bed & Dispatching Ambulance...'
                : `Confirm Emergency Booking & Reserve ${selectedBedType} Bed`}
              {!isSubmitting && <FiArrowRight size={16} />}
            </button>
          </form>
        </section>
      </div>

      {/* INTERACTIVE CHOOSE LOCATION ON MAP MODAL */}
      {isMapPickerOpen && (
        <div className="doctor-modal-backdrop" onClick={() => setIsMapPickerOpen(false)}>
          <div
            className="doctor-modal-card"
            style={{ width: 'min(780px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <h2 style={{ margin: '0 0 4px', fontFamily: 'Manrope, sans-serif', fontSize: 20 }}>
                  Choose Your Pickup Location on Map
                </h2>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                  Search a landmark/street, click anywhere on the map, or drag the orange pin to your convenient pickup spot.
                </p>
              </div>
              <button
                type="button"
                className="button button-small button-secondary"
                onClick={() => setIsMapPickerOpen(false)}
                aria-label="Close map picker"
              >
                <FiX size={16} />
              </button>
            </div>

            <form
              onSubmit={handleSearchPlace}
              style={{ display: 'flex', gap: 8, margin: '12px 0 8px', flexWrap: 'wrap' }}
            >
              <input
                type="text"
                placeholder="Search street, area, landmark (e.g. City Centre, Station Road)..."
                value={placeQuery}
                onChange={(e) => setPlaceQuery(e.target.value)}
                style={{ flex: 1, minWidth: 220 }}
              />
              <button type="submit" className="button button-small" disabled={isSearchingPlaces}>
                <FiSearch size={14} /> {isSearchingPlaces ? 'Searching...' : 'Search'}
              </button>
              <button
                type="button"
                className="button button-small button-secondary"
                onClick={() => {
                  if (!('geolocation' in navigator)) return
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      setDraftCoords({
                        lat: Number(pos.coords.latitude.toFixed(6)),
                        lng: Number(pos.coords.longitude.toFixed(6)),
                      })
                    },
                    () => setError('Unable to read current GPS location.'),
                    { enableHighAccuracy: true, timeout: 8000 }
                  )
                }}
              >
                <FiCompass size={14} /> Current GPS
              </button>
            </form>

            {placeResults.length > 0 && (
              <div
                style={{
                  border: '1px solid var(--line)',
                  borderRadius: 10,
                  marginBottom: 10,
                  maxHeight: 135,
                  overflowY: 'auto',
                  background: '#f8fafc',
                }}
              >
                {placeResults.map((res, idx) => (
                  <button
                    key={`${res.lat}-${res.lng}-${idx}`}
                    type="button"
                    onClick={() => {
                      setDraftCoords({ lat: Number(res.lat.toFixed(6)), lng: Number(res.lng.toFixed(6)) })
                      setDraftAddress(res.displayName)
                      setPlaceResults([])
                    }}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 12px',
                      border: 'none',
                      borderBottom: idx < placeResults.length - 1 ? '1px solid var(--line)' : 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      fontSize: 13,
                      color: 'var(--ink)',
                    }}
                  >
                    <FiMapPin size={12} style={{ marginRight: 6, color: '#d97706' }} />
                    {res.displayName}
                  </button>
                ))}
              </div>
            )}

            <div
              ref={pickerMapContainerRef}
              style={{ width: '100%', height: 360, borderRadius: 14, border: '1px solid var(--line)' }}
            />

            <div
              style={{
                marginTop: 12,
                padding: '10px 12px',
                borderRadius: 10,
                background: '#f8fafc',
                border: '1px solid var(--line)',
                fontSize: 13,
              }}
            >
              <strong>Selected Pickup:</strong>{' '}
              {isResolvingDraftAddr
                ? 'Finding street address...'
                : draftAddress || `${draftCoords.lat.toFixed(5)}, ${draftCoords.lng.toFixed(5)}`}
              <div style={{ fontFamily: 'monospace', color: 'var(--muted)', fontSize: 12, marginTop: 2 }}>
                Lat: {draftCoords.lat.toFixed(6)} · Lng: {draftCoords.lng.toFixed(6)}
              </div>
            </div>

            <div className="modal-actions" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="button button-small button-secondary"
                onClick={() => setIsMapPickerOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button-small"
                onClick={handleConfirmMapLocation}
              >
                <FiCheck size={14} /> Confirm Pickup Location
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
