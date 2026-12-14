import { useEffect, useMemo, useState } from 'react'
import {
  FiActivity,
  FiAlertCircle,
  FiArrowLeft,
  FiArrowRight,
  FiCheck,
  FiCheckCircle,
  FiChevronRight,
  FiCompass,
  FiDollarSign,
  FiHeart,
  FiHome,
  FiInfo,
  FiMapPin,
  FiPhone,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiUser,
  FiUsers,
} from 'react-icons/fi'
import { Link, useNavigate } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'
import { useSocket } from '../hooks/useSocket'

export type HospitalRecord = {
  id: number
  hospital_name: string
  address: string
  city: string
  phone_no: string
  total_beds: number
  available_beds: number
  icu_beds_available: number
  has_emergency_unit: boolean
  is_active: boolean
}

export type DoctorRecord = {
  id: number
  doctors_name: string
  specialization: string
  fees: string | number
  is_available: boolean
  user_id: number
  hospital_id: number
  hospital_name?: string
  doctor_email?: string
  doctor_phone?: string
  no_of_patients_booked?: number
}

export function ChooseDoctorPage() {
  const { user } = useAuth()
  const navigate = useNavigate()

  // Data states
  const [hospitals, setHospitals] = useState<HospitalRecord[]>([])
  const [doctors, setDoctors] = useState<DoctorRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  // Layered selection states (1: Hospital -> 2: Department -> 3: Doctor)
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(1)
  const [selectedHospital, setSelectedHospital] = useState<HospitalRecord | null>(null)
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null)
  const [selectedDoctor, setSelectedDoctor] = useState<DoctorRecord | null>(null)

  // Search & filter states
  const [hospitalSearch, setHospitalSearch] = useState('')
  const [selectedCity, setSelectedCity] = useState<string>('all')
  const [departmentSearch, setDepartmentSearch] = useState('')
  const [doctorSearch, setDoctorSearch] = useState('')
  const [doctorStatusFilter, setDoctorStatusFilter] = useState<'all' | 'available'>('all')

  // Booking confirmation modal state
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [bookingConfirmed, setBookingConfirmed] = useState(false)
  const [isBookingSubmitting, setIsBookingSubmitting] = useState(false)
  const [bookingError, setBookingError] = useState('')

  const { socket, isConnected } = useSocket()

  // Real-time synchronization of doctor booking count via WebSocket
  useEffect(() => {
    if (!socket) return

    const handleDoctorBookingUpdated = (data: { doctor_id?: number; id?: number; no_of_patients_booked: number }) => {
      const docId = data.doctor_id || data.id
      if (!docId) return
      setDoctors((prev) =>
        prev.map((doc) => (doc.id === docId ? { ...doc, no_of_patients_booked: data.no_of_patients_booked } : doc))
      )
      setSelectedDoctor((prev) =>
        prev && prev.id === docId ? { ...prev, no_of_patients_booked: data.no_of_patients_booked } : prev
      )
    }

    const handleDoctorsBookingCounts = (counts: Array<{ doctor_id?: number; id?: number; no_of_patients_booked: number }>) => {
      if (!Array.isArray(counts)) return
      const countMap = new Map<number, number>()
      for (const item of counts) {
        const docId = item.doctor_id || item.id
        if (docId != null) {
          countMap.set(docId, Number(item.no_of_patients_booked) || 0)
        }
      }
      setDoctors((prev) =>
        prev.map((doc) => (countMap.has(doc.id) ? { ...doc, no_of_patients_booked: countMap.get(doc.id)! } : doc))
      )
    }

    socket.on('doctor_booking_updated', handleDoctorBookingUpdated)
    socket.on('doctors_booking_counts', handleDoctorsBookingCounts)

    return () => {
      socket.off('doctor_booking_updated', handleDoctorBookingUpdated)
      socket.off('doctors_booking_counts', handleDoctorsBookingCounts)
    }
  }, [socket])

  // Fetch hospitals and doctors from PostgreSQL read endpoints
  useEffect(() => {
    let isCancelled = false
    const fetchData = async () => {
      setIsLoading(true)
      setError('')
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}

        const [hospRes, docRes] = await Promise.allSettled([
          api.get<{ hospitals: HospitalRecord[] }>('/api/admin/hospitals', { headers }),
          api.get<{ doctors: DoctorRecord[] }>('/api/admin/doctors', { headers }),
        ])

        if (isCancelled) return

        if (hospRes.status === 'fulfilled' && hospRes.value.data.hospitals) {
          setHospitals(hospRes.value.data.hospitals)
        } else if (hospRes.status === 'rejected') {
          setError(getApiError(hospRes.reason))
        }

        if (docRes.status === 'fulfilled' && docRes.value.data.doctors) {
          setDoctors(docRes.value.data.doctors)
        }
      } catch (err) {
        if (!isCancelled) {
          setError(getApiError(err))
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false)
        }
      }
    }

    void fetchData()

    return () => {
      isCancelled = true
    }
  }, [refreshKey])

  // Count available doctors per hospital
  const doctorsCountByHospital = useMemo(() => {
    const map = new Map<number, number>()
    for (const doc of doctors) {
      if (doc.hospital_id) {
        map.set(doc.hospital_id, (map.get(doc.hospital_id) || 0) + 1)
      }
    }
    return map
  }, [doctors])

  // Unique cities from hospitals list
  const availableCities = useMemo(() => {
    const cities = new Set<string>()
    for (const h of hospitals) {
      if (h.city) cities.add(h.city.trim())
    }
    return Array.from(cities).sort()
  }, [hospitals])

  // Filtered hospitals list for Step 1
  const filteredHospitals = useMemo(() => {
    const query = hospitalSearch.trim().toLowerCase()
    return hospitals.filter((h) => {
      const matchCity = selectedCity === 'all' || (h.city && h.city.trim().toLowerCase() === selectedCity.toLowerCase())
      if (!matchCity) return false
      if (!query) return true
      return (
        h.hospital_name.toLowerCase().includes(query) ||
        (h.address && h.address.toLowerCase().includes(query)) ||
        (h.city && h.city.toLowerCase().includes(query)) ||
        (h.phone_no && h.phone_no.toLowerCase().includes(query))
      )
    })
  }, [hospitals, hospitalSearch, selectedCity])

  // Departments (specializations) available at the chosen hospital for Step 2
  const availableDepartments = useMemo(() => {
    if (!selectedHospital) return []
    const hospitalDoctors = doctors.filter((d) => d.hospital_id === selectedHospital.id)
    const deptMap = new Map<string, { count: number; availableCount: number }>()

    for (const doc of hospitalDoctors) {
      const deptName = (doc.specialization || 'General Consultation').trim()
      const current = deptMap.get(deptName) || { count: 0, availableCount: 0 }
      current.count += 1
      if (doc.is_available) {
        current.availableCount += 1
      }
      deptMap.set(deptName, current)
    }

    return Array.from(deptMap.entries())
      .map(([name, stats]) => ({
        name,
        doctorCount: stats.count,
        availableCount: stats.availableCount,
      }))
      .sort((a, b) => b.doctorCount - a.doctorCount || a.name.localeCompare(b.name))
  }, [doctors, selectedHospital])

  // Filtered departments based on search query
  const filteredDepartments = useMemo(() => {
    const query = departmentSearch.trim().toLowerCase()
    if (!query) return availableDepartments
    return availableDepartments.filter((d) => d.name.toLowerCase().includes(query))
  }, [availableDepartments, departmentSearch])

  // Doctors for Step 3: filtered by selected Hospital AND selected Department
  const filteredDoctors = useMemo(() => {
    if (!selectedHospital || !selectedDepartment) return []
    const query = doctorSearch.trim().toLowerCase()

    return doctors.filter((doc) => {
      const matchHospital = doc.hospital_id === selectedHospital.id
      const matchDept = (doc.specialization || '').trim().toLowerCase() === selectedDepartment.trim().toLowerCase()
      if (!matchHospital || !matchDept) return false

      if (doctorStatusFilter === 'available' && !doc.is_available) return false

      if (!query) return true
      return (
        doc.doctors_name.toLowerCase().includes(query) ||
        (doc.doctor_email && doc.doctor_email.toLowerCase().includes(query)) ||
        (doc.doctor_phone && doc.doctor_phone.toLowerCase().includes(query)) ||
        String(doc.fees).includes(query)
      )
    })
  }, [doctors, selectedHospital, selectedDepartment, doctorSearch, doctorStatusFilter])

  // Handler: Select Hospital (Layer 1 -> Layer 2)
  const handleSelectHospital = (hospital: HospitalRecord) => {
    setSelectedHospital(hospital)
    setSelectedDepartment(null)
    setSelectedDoctor(null)
    setCurrentStep(2)
    setDepartmentSearch('')
  }

  // Handler: Select Department (Layer 2 -> Layer 3)
  const handleSelectDepartment = (deptName: string) => {
    setSelectedDepartment(deptName)
    setSelectedDoctor(null)
    setCurrentStep(3)
    setDoctorSearch('')
  }

  // Handler: Select Doctor
  const handleSelectDoctor = (doc: DoctorRecord) => {
    setSelectedDoctor(doc)
    setIsModalOpen(true)
    setBookingConfirmed(false)
    setBookingError('')
  }

  // Handler: Confirm Booking via WebSocket (with HTTP REST fallback)
  const handleConfirmBooking = async () => {
    if (!selectedHospital || !selectedDoctor) return
    setIsBookingSubmitting(true)
    setBookingError('')

    const hospitalId = selectedHospital.id
    const doctorId = selectedDoctor.id
    const bookingPayload = {
      hospital_id: hospitalId,
      doctors_id: doctorId,
      user_id: user?.id,
      patient_name: user?.name,
    }

    try {
      let bookedViaSocket = false

      // 1. Try WebSocket booking first if socket is connected
      if (socket && socket.connected) {
        try {
          await new Promise<void>((resolve, reject) => {
            const timeoutId = setTimeout(() => {
              reject(new Error('WebSocket timeout'))
            }, 3000)

            socket.emit(
              'book_doctor',
              bookingPayload,
              (response: {
                success: boolean
                message?: string
                error?: string
                data?: { no_of_patients_booked?: number }
              }) => {
                clearTimeout(timeoutId)
                if (response && response.success) {
                  if (response.data?.no_of_patients_booked != null) {
                    const newCount = Number(response.data.no_of_patients_booked)
                    setDoctors((prev) =>
                      prev.map((d) => (d.id === doctorId ? { ...d, no_of_patients_booked: newCount } : d))
                    )
                    setSelectedDoctor((prev) =>
                      prev && prev.id === doctorId ? { ...prev, no_of_patients_booked: newCount } : prev
                    )
                  }
                  bookedViaSocket = true
                  resolve()
                } else {
                  reject(new Error(response?.message || response?.error || 'WebSocket booking failed'))
                }
              }
            )
          })
        } catch (wsErr) {
          console.warn('[Booking] WebSocket booking failed or timed out, falling back to HTTP REST:', wsErr)
        }
      }

      // 2. Fall back to HTTP REST endpoint if socket was not available or failed
      if (!bookedViaSocket) {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const res = await api.post<{ no_of_patients_booked?: number }>(
          `/api/users/booking/${hospitalId}/${doctorId}`,
          bookingPayload,
          { headers }
        )
        if (res.data?.no_of_patients_booked != null) {
          const newCount = Number(res.data.no_of_patients_booked)
          setDoctors((prev) =>
            prev.map((d) => (d.id === doctorId ? { ...d, no_of_patients_booked: newCount } : d))
          )
          setSelectedDoctor((prev) =>
            prev && prev.id === doctorId ? { ...prev, no_of_patients_booked: newCount } : prev
          )
        }
      }

      setBookingConfirmed(true)
      // Trigger refresh of doctors to get updated no_of_patients_booked count from SQL
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setBookingError(getApiError(err))
    } finally {
      setIsBookingSubmitting(false)
    }
  }

  // Helper to step back
  const goToStep = (step: 1 | 2 | 3) => {
    if (step === 1) {
      setCurrentStep(1)
    } else if (step === 2 && selectedHospital) {
      setCurrentStep(2)
      setSelectedDoctor(null)
    } else if (step === 3 && selectedHospital && selectedDepartment) {
      setCurrentStep(3)
    }
  }

  // Department icon resolver
  const getDepartmentIcon = (deptName: string) => {
    const lower = deptName.toLowerCase()
    if (lower.includes('cardio') || lower.includes('heart')) return <FiHeart size={22} />
    if (lower.includes('emerg') || lower.includes('trauma') || lower.includes('icu')) return <FiActivity size={22} />
    if (lower.includes('neuro') || lower.includes('brain')) return <FiCompass size={22} />
    if (lower.includes('ortho') || lower.includes('bone') || lower.includes('surg')) return <FiShield size={22} />
    return <FiUser size={22} />
  }

  return (
    <main className="app-main">
      {/* Top Navigation & Header */}
      <Link className="text-link" to="/dashboard" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to dashboard
      </Link>

      <div className="page-heading">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div className="eyebrow">Layer-by-Layer Doctor Selection</div>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: '4px 10px',
              borderRadius: 14,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: isConnected ? '#e6f7ef' : '#fef3e7',
              color: isConnected ? '#087443' : '#b25e09',
              border: `1px solid ${isConnected ? '#a3e2c0' : '#fbd38d'}`
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: isConnected ? '#10b981' : '#f59e0b',
                display: 'inline-block'
              }}
            />
            {isConnected ? 'WebSocket: Live Connected' : 'WebSocket: Connecting...'}
          </span>
        </div>
        <h1>Choose Doctor by Hospital & Department</h1>
        <p>Find and consult verified doctors step-by-step: 1st Hospital → 2nd Department → 3rd Doctor.</p>
      </div>

      {/* Stepper Progress Bar */}
      <div className="doctor-stepper">
        <button
          type="button"
          className={`stepper-step ${currentStep === 1 ? 'active' : 'completed'}`}
          onClick={() => goToStep(1)}
        >
          <span className="step-circle">{currentStep > 1 ? <FiCheck size={14} /> : '1'}</span>
          <div className="step-label">
            <span className="step-num">Step 1</span>
            <strong>Choose Hospital</strong>
            {selectedHospital && <small>{selectedHospital.hospital_name}</small>}
          </div>
        </button>

        <div className={`stepper-arrow ${currentStep >= 2 ? 'active' : ''}`}>
          <FiChevronRight size={18} />
        </div>

        <button
          type="button"
          className={`stepper-step ${currentStep === 2 ? 'active' : currentStep === 3 ? 'completed' : 'disabled'}`}
          onClick={() => goToStep(2)}
          disabled={!selectedHospital}
        >
          <span className="step-circle">{currentStep > 2 ? <FiCheck size={14} /> : '2'}</span>
          <div className="step-label">
            <span className="step-num">Step 2</span>
            <strong>Select Department</strong>
            {selectedDepartment && <small>{selectedDepartment}</small>}
          </div>
        </button>

        <div className={`stepper-arrow ${currentStep === 3 ? 'active' : ''}`}>
          <FiChevronRight size={18} />
        </div>

        <button
          type="button"
          className={`stepper-step ${currentStep === 3 ? 'active' : 'disabled'}`}
          onClick={() => goToStep(3)}
          disabled={!selectedHospital || !selectedDepartment}
        >
          <span className="step-circle">3</span>
          <div className="step-label">
            <span className="step-num">Step 3</span>
            <strong>Choose Doctor</strong>
            {selectedDoctor && <small>{selectedDoctor.doctors_name}</small>}
          </div>
        </button>
      </div>

      {/* Breadcrumb Navigation Strip */}
      <div className="layer-breadcrumb-strip">
        <span className="breadcrumb-item" onClick={() => goToStep(1)}>
          <FiHome size={13} /> All Hospitals
        </span>
        {selectedHospital && (
          <>
            <FiChevronRight size={13} className="breadcrumb-separator" />
            <span className={`breadcrumb-item ${currentStep === 2 ? 'current' : ''}`} onClick={() => goToStep(2)}>
              <strong>{selectedHospital.hospital_name}</strong>
              {currentStep > 2 && <small>(Change)</small>}
            </span>
          </>
        )}
        {selectedDepartment && (
          <>
            <FiChevronRight size={13} className="breadcrumb-separator" />
            <span className={`breadcrumb-item ${currentStep === 3 ? 'current' : ''}`} onClick={() => goToStep(3)}>
              <strong>{selectedDepartment}</strong>
            </span>
          </>
        )}
        <div style={{ marginLeft: 'auto' }}>
          <button
            type="button"
            className="button-sync-small"
            onClick={() => setRefreshKey((k) => k + 1)}
            disabled={isLoading}
          >
            <FiRefreshCw size={12} className={isLoading ? 'spin' : ''} />
            {isLoading ? 'Syncing...' : 'Sync Database'}
          </button>
        </div>
      </div>

      {/* Global Error Banner */}
      {error && (
        <div className="error-banner" style={{ marginBottom: 20 }}>
          <FiAlertCircle size={17} />
          <span>{error}</span>
        </div>
      )}

      {/* Loading Screen */}
      {isLoading && (
        <div className="choose-doctor-loading">
          <FiRefreshCw size={24} className="spin" />
          <p>Loading accredited hospitals and specialist clinical directory from database...</p>
        </div>
      )}

      {/* ========================================================================= */}
      {/* LAYER 1: CHOOSE HOSPITAL */}
      {/* ========================================================================= */}
      {!isLoading && currentStep === 1 && (
        <section className="layer-section">
          <div className="layer-heading-box">
            <div className="layer-badge">Layer 1 of 3</div>
            <h2>Select a Healthcare Facility</h2>
            <p>Pick a verified hospital or trauma center to view its specialized medical departments.</p>
          </div>

          {/* Hospital Search and Filters */}
          <div className="layer-filter-bar">
            <div className="search-field-wrap" style={{ flex: 1 }}>
              <FiSearch size={16} />
              <input
                type="text"
                placeholder="Search hospitals by facility name, address, city, or phone..."
                value={hospitalSearch}
                onChange={(e) => setHospitalSearch(e.target.value)}
              />
            </div>

            {availableCities.length > 0 && (
              <div className="filter-pill-group">
                <button
                  type="button"
                  className={`category-pill ${selectedCity === 'all' ? 'active' : ''}`}
                  onClick={() => setSelectedCity('all')}
                >
                  All Cities ({hospitals.length})
                </button>
                {availableCities.map((city) => (
                  <button
                    key={city}
                    type="button"
                    className={`category-pill ${selectedCity.toLowerCase() === city.toLowerCase() ? 'active' : ''}`}
                    onClick={() => setSelectedCity(city)}
                  >
                    {city}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Hospitals Grid */}
          <div className="hospital-select-grid">
            {filteredHospitals.map((hospital) => {
              const docCount = doctorsCountByHospital.get(hospital.id) || 0
              return (
                <div
                  key={hospital.id}
                  className="hospital-card-interactive"
                  onClick={() => handleSelectHospital(hospital)}
                >
                  <div className="hospital-card-top">
                    <div className="hospital-avatar">
                      <FiHome size={22} />
                    </div>
                    <div className="hospital-title-wrap">
                      <h3>{hospital.hospital_name}</h3>
                      <span className="hospital-location">
                        <FiMapPin size={13} /> {hospital.address}{hospital.city ? `, ${hospital.city}` : ''}
                      </span>
                    </div>
                    {hospital.has_emergency_unit ? (
                      <span className="tag-emergency">24/7 ER Ready</span>
                    ) : (
                      <span className="tag-standard">Standard Care</span>
                    )}
                  </div>

                  <div className="hospital-card-body">
                    <div className="hospital-metrics-row">
                      <div className="metric-item">
                        <span className="label">Available Beds</span>
                        <strong className={hospital.available_beds > 0 ? 'text-teal' : 'text-muted'}>
                          {hospital.available_beds} / {hospital.total_beds}
                        </strong>
                      </div>
                      <div className="metric-item">
                        <span className="label">ICU Units</span>
                        <strong className="text-rose">{hospital.icu_beds_available}</strong>
                      </div>
                      <div className="metric-item">
                        <span className="label">Emergency Line</span>
                        <a
                          href={`tel:${hospital.phone_no}`}
                          onClick={(e) => e.stopPropagation()}
                          className="phone-link"
                        >
                          <FiPhone size={11} /> {hospital.phone_no || 'N/A'}
                        </a>
                      </div>
                    </div>
                  </div>

                  <div className="hospital-card-footer">
                    <span className="specialists-badge">
                      <FiUsers size={13} /> {docCount} Specialist{docCount === 1 ? '' : 's'} On-Site
                    </span>
                    <button type="button" className="button-select-step">
                      Choose Hospital & Departments <FiArrowRight size={14} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          {filteredHospitals.length === 0 && (
            <div className="empty-layer-state">
              <FiHome size={32} />
              <h3>No Hospitals Match Your Search</h3>
              <p>Try clearing your search query or selecting "All Cities".</p>
              <button
                type="button"
                className="button button-small button-secondary"
                onClick={() => {
                  setHospitalSearch('')
                  setSelectedCity('all')
                }}
              >
                Reset Filters
              </button>
            </div>
          )}
        </section>
      )}

      {/* ========================================================================= */}
      {/* LAYER 2: CHOOSE DEPARTMENT (SPECIALIZATION) */}
      {/* ========================================================================= */}
      {!isLoading && currentStep === 2 && selectedHospital && (
        <section className="layer-section">
          {/* Active Hospital Context Banner */}
          <div className="selected-context-banner">
            <div className="context-icon hospital">
              <FiHome size={22} />
            </div>
            <div className="context-info">
              <span className="context-eyebrow">Selected Hospital Facility</span>
              <h3>{selectedHospital.hospital_name}</h3>
              <p>
                <FiMapPin size={12} /> {selectedHospital.address}, {selectedHospital.city} ·{' '}
                <FiPhone size={12} /> {selectedHospital.phone_no}
              </p>
            </div>
            <button
              type="button"
              className="button button-small button-secondary"
              onClick={() => goToStep(1)}
            >
              Change Hospital
            </button>
          </div>

          <div className="layer-heading-box" style={{ marginTop: 24 }}>
            <div className="layer-badge">Layer 2 of 3</div>
            <h2>Choose Clinical Department</h2>
            <p>Select the medical discipline or specialized clinic at {selectedHospital.hospital_name}.</p>
          </div>

          {/* Department Search */}
          <div className="layer-filter-bar">
            <div className="search-field-wrap" style={{ flex: 1 }}>
              <FiSearch size={16} />
              <input
                type="text"
                placeholder="Search departments (e.g. Cardiology, Emergency, General Medicine)..."
                value={departmentSearch}
                onChange={(e) => setDepartmentSearch(e.target.value)}
              />
            </div>
          </div>

          {/* Departments Grid */}
          <div className="department-select-grid">
            {filteredDepartments.map((dept) => (
              <div
                key={dept.name}
                className="department-card-interactive"
                onClick={() => handleSelectDepartment(dept.name)}
              >
                <div className="department-card-icon">
                  {getDepartmentIcon(dept.name)}
                </div>
                <div className="department-card-content">
                  <h3>{dept.name}</h3>
                  <div className="department-status-row">
                    <span className="stat-pill teal">
                      <FiUsers size={12} /> {dept.doctorCount} Doctor{dept.doctorCount === 1 ? '' : 's'}
                    </span>
                    {dept.availableCount > 0 ? (
                      <span className="status-pill online">
                        ● {dept.availableCount} On Duty
                      </span>
                    ) : (
                      <span className="status-pill busy">
                        ○ Off Duty
                      </span>
                    )}
                  </div>
                  <p className="dept-action-text">
                    Select Department <FiArrowRight size={13} />
                  </p>
                </div>
              </div>
            ))}
          </div>

          {filteredDepartments.length === 0 && availableDepartments.length > 0 && (
            <div className="empty-layer-state">
              <FiSearch size={32} />
              <h3>No Departments Found</h3>
              <p>No department matches "{departmentSearch}".</p>
              <button
                type="button"
                className="button button-small button-secondary"
                onClick={() => setDepartmentSearch('')}
              >
                Clear Search
              </button>
            </div>
          )}

          {availableDepartments.length === 0 && (
            <div className="empty-layer-state">
              <FiInfo size={32} />
              <h3>No Doctors Assigned to this Hospital Yet</h3>
              <p>
                There are currently no doctors linked to {selectedHospital.hospital_name} in the database.
              </p>
              <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginTop: 14 }}>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => goToStep(1)}
                >
                  Choose Another Hospital <FiArrowRight size={14} />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ========================================================================= */}
      {/* LAYER 3: CHOOSE DOCTOR */}
      {/* ========================================================================= */}
      {!isLoading && currentStep === 3 && selectedHospital && selectedDepartment && (
        <section className="layer-section">
          {/* Active Context Banner for Hospital & Department */}
          <div className="selected-context-banner multiple">
            <div className="context-chunk">
              <span className="context-eyebrow">1. Selected Hospital</span>
              <strong>{selectedHospital.hospital_name}</strong>
              <small>{selectedHospital.city} · <button type="button" className="link-button" onClick={() => goToStep(1)}>Change</button></small>
            </div>

            <div className="context-divider">
              <FiChevronRight size={18} />
            </div>

            <div className="context-chunk">
              <span className="context-eyebrow">2. Selected Department</span>
              <strong className="text-teal">{selectedDepartment}</strong>
              <small><button type="button" className="link-button" onClick={() => goToStep(2)}>Change Department</button></small>
            </div>

            <div style={{ marginLeft: 'auto' }}>
              <button
                type="button"
                className="button button-small button-secondary"
                onClick={() => goToStep(2)}
              >
                <FiArrowLeft size={14} /> Back to Departments
              </button>
            </div>
          </div>

          <div className="layer-heading-box" style={{ marginTop: 24 }}>
            <div className="layer-badge">Layer 3 of 3</div>
            <h2>Choose Doctor in {selectedDepartment}</h2>
            <p>Select an accredited physician for consultation, assessment, or triage at {selectedHospital.hospital_name}.</p>
          </div>

          {/* Doctor Filter Bar */}
          <div className="layer-filter-bar">
            <div className="search-field-wrap" style={{ flex: 1 }}>
              <FiSearch size={16} />
              <input
                type="text"
                placeholder="Search doctors by name, email, or mobile number..."
                value={doctorSearch}
                onChange={(e) => setDoctorSearch(e.target.value)}
              />
            </div>

            <div className="filter-pill-group">
              <button
                type="button"
                className={`category-pill ${doctorStatusFilter === 'all' ? 'active' : ''}`}
                onClick={() => setDoctorStatusFilter('all')}
              >
                All Specialists ({filteredDoctors.length})
              </button>
              <button
                type="button"
                className={`category-pill ${doctorStatusFilter === 'available' ? 'active' : ''}`}
                onClick={() => setDoctorStatusFilter('available')}
              >
                Available On-Duty Only
              </button>
            </div>
          </div>

          {/* Doctors Grid */}
          <div className="doctor-select-grid">
            {filteredDoctors.map((doc) => (
              <div key={doc.id} className="doctor-consult-card">
                <div className="doctor-card-header">
                  <div className="doctor-avatar-circle">
                    {doc.doctors_name ? doc.doctors_name.replace('Dr.', '').trim()[0] || 'D' : 'D'}
                  </div>
                  <div className="doctor-title-info">
                    <h3>{doc.doctors_name}</h3>
                    <span className="specialization-tag">{doc.specialization}</span>
                  </div>
                  <span className={`status-pill ${doc.is_available ? 'online' : 'busy'}`}>
                    {doc.is_available ? '● Available' : '○ Off-Duty'}
                  </span>
                </div>

                <div className="doctor-card-details">
                  <div className="detail-row">
                    <span className="detail-label">Affiliated Facility:</span>
                    <strong>{selectedHospital.hospital_name}</strong>
                  </div>
                  <div className="detail-row">
                    <span className="detail-label">Consultation Fee:</span>
                    <strong className="fee-value">
                      <FiDollarSign size={14} /> ₹{doc.fees || '500'}
                    </strong>
                  </div>
                  {doc.doctor_phone && (
                    <div className="detail-row">
                      <span className="detail-label">Contact Mobile:</span>
                      <a href={`tel:${doc.doctor_phone}`} className="phone-link">
                        <FiPhone size={12} /> {doc.doctor_phone}
                      </a>
                    </div>
                  )}
                  {doc.doctor_email && (
                    <div className="detail-row">
                      <span className="detail-label">Email:</span>
                      <small style={{ color: 'var(--muted)' }}>{doc.doctor_email}</small>
                    </div>
                  )}
                  <div className="detail-row">
                    <span className="detail-label">Patients Booked:</span>
                    <strong style={{ color: 'var(--teal-dark)' }}>
                      {doc.no_of_patients_booked ?? 0}
                    </strong>
                  </div>
                </div>

                <div className="doctor-card-action">
                  <button
                    type="button"
                    className="button button-small"
                    style={{ width: '100%' }}
                    onClick={() => handleSelectDoctor(doc)}
                  >
                    Select & Book Doctor <FiArrowRight size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {filteredDoctors.length === 0 && (
            <div className="empty-layer-state">
              <FiUser size={32} />
              <h3>No Doctors Found in this Department</h3>
              <p>
                No doctor matches your filter criteria in <strong>{selectedDepartment}</strong>.
              </p>
              <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginTop: 14 }}>
                <button
                  type="button"
                  className="button button-small button-secondary"
                  onClick={() => {
                    setDoctorSearch('')
                    setDoctorStatusFilter('all')
                  }}
                >
                  Reset Filter
                </button>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => goToStep(2)}
                >
                  Choose Another Department
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ========================================================================= */}
      {/* SELECTION / BOOKING CONFIRMATION MODAL */}
      {/* ========================================================================= */}
      {isModalOpen && selectedDoctor && selectedHospital && selectedDepartment && (
        <div className="doctor-modal-backdrop" onClick={() => setIsModalOpen(false)}>
          <div className="doctor-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-icon-badge">
                <FiCheckCircle size={28} />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <h2>{bookingConfirmed ? 'Consultation Selected!' : 'Confirm Doctor Consultation'}</h2>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 12,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      background: isConnected ? '#e6f7ef' : '#fef3e7',
                      color: isConnected ? '#087443' : '#b25e09',
                      border: `1px solid ${isConnected ? '#a3e2c0' : '#fbd38d'}`
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: isConnected ? '#10b981' : '#f59e0b',
                        display: 'inline-block'
                      }}
                    />
                    {isConnected ? 'WebSocket Ready' : 'HTTP Mode'}
                  </span>
                </div>
                <p>Review the layer-by-layer selected details before proceeding.</p>
              </div>
            </div>

            <div className="modal-summary-grid">
              <div className="summary-block">
                <span className="summary-label">1. Hospital Facility</span>
                <strong>{selectedHospital.hospital_name}</strong>
                <small>{selectedHospital.address}, {selectedHospital.city}</small>
                <small>Emergency: {selectedHospital.phone_no}</small>
              </div>

              <div className="summary-block">
                <span className="summary-label">2. Department / Discipline</span>
                <strong className="text-teal">{selectedDepartment}</strong>
                <small>Clinical Triage & Specialist Care</small>
              </div>

              <div className="summary-block highlight">
                <span className="summary-label">3. Chosen Doctor</span>
                <strong>{selectedDoctor.doctors_name}</strong>
                <small>Consultation Fee: ₹{selectedDoctor.fees || '500'}</small>
                <small>Status: {selectedDoctor.is_available ? 'Available On Duty' : 'Off-Duty'}</small>
                <small>Currently Booked: {selectedDoctor.no_of_patients_booked ?? 0} patients</small>
              </div>

              <div className="summary-block">
                <span className="summary-label">4. Patient Registration</span>
                <strong>{user?.name || 'Registered User'}</strong>
                <small>Connecting to {selectedDoctor.doctors_name}</small>
                <small>Account: {user?.role ? user.role.toUpperCase() : 'Active Patient'}</small>
              </div>
            </div>

            {bookingError && (
              <div className="form-alert" role="alert" style={{ marginBottom: 18 }}>
                <FiAlertCircle size={16} /> {bookingError}
              </div>
            )}

            {bookingConfirmed ? (
              <div className="confirmation-banner">
                <FiCheck size={18} />
                <div>
                  <strong>Doctor Confirmed & Patient Registered!</strong>
                  <p>
                    {selectedDoctor.doctors_name} at {selectedHospital.hospital_name} has been appointed for patient <strong>{user?.name}</strong>. The patient record is now connected with this doctor in the database!
                  </p>
                </div>
              </div>
            ) : null}

            <div className="modal-actions">
              {!bookingConfirmed ? (
                <>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => setIsModalOpen(false)}
                    disabled={isBookingSubmitting}
                  >
                    Change Selection
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={isBookingSubmitting}
                    onClick={handleConfirmBooking}
                  >
                    {isBookingSubmitting ? (
                      <>
                        <FiRefreshCw size={15} className="spin" /> Appointing Doctor...
                      </>
                    ) : (
                      <>
                        Confirm Doctor Consultation <FiCheck size={15} />
                      </>
                    )}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                      setIsModalOpen(false)
                      navigate('/dashboard')
                    }}
                  >
                    Return to Dashboard
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      setIsModalOpen(false)
                      navigate('/patients/new')
                    }}
                  >
                    Proceed to Patient Intake <FiArrowRight size={15} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
