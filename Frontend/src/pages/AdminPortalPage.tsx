import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  FiActivity,
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiCheckCircle,
  FiCompass,
  FiDroplet,
  FiHome,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiTrash2,
  FiTruck,
  FiUser,
  FiUserCheck,
  FiUsers,
} from 'react-icons/fi'
import { Link, useLocation } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import {
  ALL_BLOOD_GROUPS,
  BloodInventoryManager,
  type BloodInventoryItem,
} from '../components/BloodInventoryManager'
import { CopyLinkAction } from '../components/CopyLinkAction'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'
import { useSocket } from '../hooks/useSocket'

type AdminTab = 'hospitals' | 'doctors' | 'ambulances' | 'blood' | 'users'
type RoleDirectoryTab = 'all' | 'hospital' | 'doctor' | 'driver' | 'user' | 'admin'
type DeletableResource = 'hospitals' | 'doctors' | 'ambulances' | 'users' | 'blood-bookings'

// SQL Record Types
type UserRecord = {
  id: number
  name: string
  email: string
  phone_number: string
  role: 'user' | 'doctor' | 'driver' | 'admin' | 'hospital'
  is_active: boolean
  created_at?: string
}

type HospitalRecord = {
  id: number
  hospital_name: string
  address: string
  city: string
  phone_no: string
  latitude: number | string
  longitude: number | string
  total_beds: number | string
  available_beds: number
  icu_beds_available: number
  has_emergency_unit: boolean
  is_active: boolean
  is_blood_bank?: boolean
  blood_inventory?: BloodInventoryItem[]
}

type BloodBookingRecord = {
  id: number
  hospital_id: number
  blood_group: string
  patient_name: string
  contact_person_name: string
  contact_person_phone: string
  patient_address: string
  prescription_photo: string
  status: string
  hospital_name?: string
  hospital_city?: string
  hospital_phone?: string
  booked_by_name?: string
  booked_by_email?: string
  created_at: string
}

type DoctorRecord = {
  id: number
  doctors_name: string
  specialization: string
  fees: string
  is_available: boolean
  user_id: number
  hospital_id: number
  hospital_name?: string
  doctor_email?: string
  doctor_phone?: string
  no_of_patients_booked?: number
}

type AmbulanceRecord = {
  id: number
  vehicle_number: string
  type: 'basic' | 'advanced' | 'icu'
  status: 'available' | 'busy' | 'maintenance'
  driver_id: number | null
  hospital_id: number | null
  current_latitude?: number | string | null
  current_longitude?: number | string | null
  hospital_name?: string
  driver_name?: string
  driver_phone?: string
  driver_email?: string
}

type PatientRecord = {
  id: number
  patient_name: string
  user_id?: number | null
  created_by?: number
  date_of_birth: string
  gender: string
  blood_group?: string | null
  allergies?: string | null
  medical_conditions?: string | null
  emergency_contact_name: string
  emergency_contact_phone: string
  address: string
  user_email?: string
  user_phone?: string
  doctor_id?: number | null
  doctor_name?: string | null
  doctor_specialization?: string | null
  hospital_id?: number | null
  hospital_name?: string | null
}

// Form state types
type HospitalForm = {
  hospital_name: string
  address: string
  city: string
  phone_no: string
  latitude: string
  longitude: string
  total_beds: number
  available_beds: number
  icu_beds_available: number
  has_emergency_unit: boolean
  is_active: boolean
  is_blood_bank: boolean
  blood_groups: Record<string, { enabled: boolean; price_per_litre: string }>
}

type DoctorForm = {
  doctors_name: string
  user_id: string
  hospital_id: string
  specialization: string
  fees: string
  is_available: boolean
}

type AmbulanceForm = {
  vehicle_number: string
  driver_id: string
  hospital_id: string
  type: 'basic' | 'advanced' | 'icu'
  status: 'available' | 'busy' | 'maintenance'
  current_latitude: string
  current_longitude: string
}

const initialBloodGroupSelection: Record<string, { enabled: boolean; price_per_litre: string }> =
  Object.fromEntries(ALL_BLOOD_GROUPS.map((bg) => [bg, { enabled: false, price_per_litre: '1200' }]))

const initialHospital: HospitalForm = {
  hospital_name: '',
  address: '',
  city: '',
  phone_no: '',
  latitude: '28.6139',
  longitude: '77.2090',
  total_beds: 120,
  available_beds: 35,
  icu_beds_available: 8,
  has_emergency_unit: true,
  is_active: true,
  is_blood_bank: false,
  blood_groups: initialBloodGroupSelection,
}

const initialDoctor: DoctorForm = {
  doctors_name: '',
  user_id: '1',
  hospital_id: '1',
  specialization: 'Emergency Medicine',
  fees: '',
  is_available: true,
}

const initialAmbulance: AmbulanceForm = {
  vehicle_number: '',
  driver_id: '1',
  hospital_id: '1',
  type: 'advanced',
  status: 'available',
  current_latitude: '28.6139',
  current_longitude: '77.2090',
}

const specializations = [
  'Emergency Medicine',
  'Trauma Surgery',
  'Cardiology',
  'Neurology',
  'Critical Care & ICU',
  'Pediatrics',
  'Orthopedics',
  'Anesthesiology',
  'General Medicine',
]

function getTabFromLocation(pathname: string, search: string): AdminTab {
  if (pathname === '/manage-users' || search.includes('tab=users')) return 'users'
  if (search.includes('tab=doctors')) return 'doctors'
  if (search.includes('tab=ambulances')) return 'ambulances'
  if (search.includes('tab=blood')) return 'blood'
  return 'hospitals'
}

export function AdminPortalPage() {
  const { user } = useAuth()
  const isAdmin = String(user?.role || '').trim().toLowerCase() === 'admin'
  const location = useLocation()
  const [selectedTab, setSelectedTab] = useState<AdminTab | null>(null)
  const activeTab: AdminTab = selectedTab ?? getTabFromLocation(location.pathname, location.search)

  // Sub-tab for segregated User & Role Directory
  const [activeRoleCategory, setActiveRoleCategory] = useState<RoleDirectoryTab>('all')

  // Form states
  const [hospitalForm, setHospitalForm] = useState<HospitalForm>(initialHospital)
  const [doctorForm, setDoctorForm] = useState<DoctorForm>(initialDoctor)
  const [ambulanceForm, setAmbulanceForm] = useState<AmbulanceForm>(initialAmbulance)

  // Real SQL Database states (no mock data)
  const [sqlUsers, setSqlUsers] = useState<UserRecord[]>([])
  const [sqlHospitals, setSqlHospitals] = useState<HospitalRecord[]>([])
  const [sqlDoctors, setSqlDoctors] = useState<DoctorRecord[]>([])
  const [sqlAmbulances, setSqlAmbulances] = useState<AmbulanceRecord[]>([])
  const [sqlPatients, setSqlPatients] = useState<PatientRecord[]>([])
  const [sqlBloodBookings, setSqlBloodBookings] = useState<BloodBookingRecord[]>([])
  const [selectedBloodHospitalId, setSelectedBloodHospitalId] = useState<number | null>(null)
  const [isLoadingSql, setIsLoadingSql] = useState<boolean>(true)
  const [sqlError, setSqlError] = useState<string>('')

  // Status feedback states for forms
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<{
    resource: DeletableResource
    id: number
    label: string
  } | null>(null)
  const [deletingKey, setDeletingKey] = useState<string | null>(null)

  // Search filter
  const [directorySearch, setDirectorySearch] = useState('')

  const resetMessages = () => {
    setError('')
    setSuccess('')
  }

  // Trigger counter for re-fetching SQL data
  const [reloadTrigger, setReloadTrigger] = useState(0)

  const { socket } = useSocket()

  // Real-time synchronization of doctor booking count via WebSocket
  useEffect(() => {
    if (!socket) return

    const handleDoctorBookingUpdated = (data: { doctor_id?: number; id?: number; no_of_patients_booked: number }) => {
      const docId = data.doctor_id || data.id
      if (!docId) return
      setSqlDoctors((prev) =>
        prev.map((doc) => (doc.id === docId ? { ...doc, no_of_patients_booked: data.no_of_patients_booked } : doc))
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
      setSqlDoctors((prev) =>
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

  const triggerRefresh = () => {
    setIsLoadingSql(true)
    setReloadTrigger((c) => c + 1)
  }

  useEffect(() => {
    let ignore = false
    const load = async () => {
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}

        const [usersRes, hospRes, docRes, ambRes, patRes, bloodRes] = await Promise.allSettled([
          api.get<{ users: UserRecord[] }>('/api/admin/users', { headers }),
          api.get<{ hospitals: HospitalRecord[] }>('/api/admin/hospitals', { headers }),
          api.get<{ doctors: DoctorRecord[] }>('/api/admin/doctors', { headers }),
          api.get<{ ambulances: AmbulanceRecord[] }>('/api/admin/ambulances', { headers }),
          api.get<{ patients: PatientRecord[] }>('/api/admin/patients', { headers }),
          api.get<{ bookings: BloodBookingRecord[] }>('/api/blood-banks/bookings', { headers }),
        ])

        if (ignore) return

        if (usersRes.status === 'fulfilled' && usersRes.value.data.users) {
          setSqlUsers(usersRes.value.data.users)
        }
        if (hospRes.status === 'fulfilled' && hospRes.value.data.hospitals) {
          const hList = hospRes.value.data.hospitals
          setSqlHospitals(hList)
          setSelectedBloodHospitalId((prev) =>
            prev && hList.some((h) => h.id === prev) ? prev : hList[0]?.id ?? null
          )
        }
        if (docRes.status === 'fulfilled' && docRes.value.data.doctors) {
          setSqlDoctors(docRes.value.data.doctors)
        }
        if (ambRes.status === 'fulfilled' && ambRes.value.data.ambulances) {
          setSqlAmbulances(ambRes.value.data.ambulances)
        }
        if (patRes.status === 'fulfilled' && patRes.value.data.patients) {
          setSqlPatients(patRes.value.data.patients)
        }
        if (bloodRes.status === 'fulfilled' && bloodRes.value.data.bookings) {
          setSqlBloodBookings(bloodRes.value.data.bookings)
        }
      } catch (err) {
        if (!ignore) setSqlError(getApiError(err))
      } finally {
        if (!ignore) setIsLoadingSql(false)
      }
    }

    void load()

    return () => {
      ignore = true
    }
  }, [reloadTrigger])

  // Submit Hospital
  async function handleHospitalSubmit(e: FormEvent) {
    e.preventDefault()
    resetMessages()
    setIsSubmitting(true)
    const token = getAuthToken()
    try {
      const payload = {
        hospital_name: hospitalForm.hospital_name,
        address: hospitalForm.address,
        city: hospitalForm.city,
        phone_no: hospitalForm.phone_no,
        latitude: parseFloat(hospitalForm.latitude) || 0,
        longitude: parseFloat(hospitalForm.longitude) || 0,
        total_beds: Number(hospitalForm.total_beds) || 0,
        available_beds: Number(hospitalForm.available_beds) || 0,
        icu_beds_available: Number(hospitalForm.icu_beds_available) || 0,
        has_emergency_unit: Boolean(hospitalForm.has_emergency_unit),
        is_active: Boolean(hospitalForm.is_active),
        is_blood_bank: Boolean(hospitalForm.is_blood_bank),
        blood_groups: hospitalForm.is_blood_bank
          ? Object.entries(hospitalForm.blood_groups)
              .filter(([, cfg]) => cfg.enabled)
              .map(([blood_group, cfg]) => ({
                blood_group,
                status: 'AVAILABLE',
                units_available: 1,
                price_per_litre: Math.max(0, Number(cfg.price_per_litre) || 0),
              }))
          : [],
      }

      const { data } = await api.post<{ message?: string }>('/api/admin/hospital_update', payload, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })

      setSuccess(data.message || 'Hospital details added successfully.')
      setHospitalForm(initialHospital)
      triggerRefresh()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  // Submit Doctor
  async function handleDoctorSubmit(e: FormEvent) {
    e.preventDefault()
    resetMessages()
    setIsSubmitting(true)
    const token = getAuthToken()
    try {
      const payload = {
        doctors_name: doctorForm.doctors_name,
        user_id: parseInt(doctorForm.user_id, 10) || 1,
        hospital_id: parseInt(doctorForm.hospital_id, 10) || 1,
        specialization: doctorForm.specialization,
        fees: doctorForm.fees,
        is_available: Boolean(doctorForm.is_available),
      }

      const { data } = await api.post<{ message?: string }>('/api/admin/doctors_update', payload, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })

      setSuccess(data.message || 'Doctor details updated successfully.')
      setDoctorForm(initialDoctor)
      triggerRefresh()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  // Submit Ambulance
  async function handleAmbulanceSubmit(e: FormEvent) {
    e.preventDefault()
    resetMessages()
    setIsSubmitting(true)
    const token = getAuthToken()
    try {
      const payload = {
        vehicle_number: ambulanceForm.vehicle_number,
        driver_id: parseInt(ambulanceForm.driver_id, 10) || null,
        hospital_id: parseInt(ambulanceForm.hospital_id, 10) || null,
        type: ambulanceForm.type,
        status: ambulanceForm.status,
        current_latitude: parseFloat(ambulanceForm.current_latitude) || null,
        current_longitude: parseFloat(ambulanceForm.current_longitude) || null,
      }

      const { data } = await api.post<{ message?: string }>('/api/admin/ambulance_update', payload, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })

      setSuccess(data.message || 'Ambulance details updated successfully.')
      setAmbulanceForm(initialAmbulance)
      triggerRefresh()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleDeleteRecord(resource: DeletableResource, id: number, label: string) {
    resetMessages()
    const key = `${resource}-${id}`
    setDeletingKey(key)
    const token = getAuthToken()
    try {
      const deleteUrl =
        resource === 'blood-bookings'
          ? `/api/blood-banks/bookings/${id}`
          : `/api/admin/${resource}/${id}`
      const { data } = await api.delete<{ message?: string }>(deleteUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })

      if (resource === 'hospitals') {
        setSqlHospitals((prev) => prev.filter((item) => item.id !== id))
        setSqlDoctors((prev) => prev.filter((item) => item.hospital_id !== id))
        setSqlBloodBookings((prev) => prev.filter((item) => item.hospital_id !== id))
      } else if (resource === 'doctors') {
        setSqlDoctors((prev) => prev.filter((item) => item.id !== id))
      } else if (resource === 'ambulances') {
        setSqlAmbulances((prev) => prev.filter((item) => item.id !== id))
      } else if (resource === 'users') {
        setSqlUsers((prev) => prev.filter((item) => item.id !== id))
        setSqlDoctors((prev) => prev.filter((item) => item.user_id !== id))
      } else if (resource === 'blood-bookings') {
        setSqlBloodBookings((prev) => prev.filter((item) => item.id !== id))
      }

      setConfirmDelete(null)
      setSuccess(data.message || `${label} deleted permanently.`)
      triggerRefresh()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setDeletingKey(null)
    }
  }

  function renderDeleteControl(resource: DeletableResource, id: number, label: string, disabled?: boolean) {
    if (!isAdmin) return null
    const key = `${resource}-${id}`
    const isConfirming = confirmDelete?.resource === resource && confirmDelete.id === id
    const isDeleting = deletingKey === key

    if (isConfirming) {
      return (
        <span className="delete-confirm-group">
          <button
            type="button"
            className="button-delete-confirm"
            disabled={isDeleting}
            onClick={() => void handleDeleteRecord(resource, id, label)}
          >
            {isDeleting ? 'Deleting...' : 'Confirm'}
          </button>
          <button
            type="button"
            className="button-delete-cancel"
            disabled={isDeleting}
            onClick={() => setConfirmDelete(null)}
          >
            Cancel
          </button>
        </span>
      )
    }

    return (
      <button
        type="button"
        className="button-delete-small"
        disabled={disabled || deletingKey !== null}
        title={disabled ? 'Active admin account cannot be deleted' : `Permanently delete ${label}`}
        aria-label={`Delete ${label}`}
        onClick={() => {
          resetMessages()
          setConfirmDelete({ resource, id, label })
        }}
      >
        <FiTrash2 size={13} />
        <span>Delete</span>
      </button>
    )
  }

  // Filter query
  const query = directorySearch.toLowerCase().trim()
  const filterBySearch = (...fields: (string | number | undefined | null)[]) => {
    if (!query) return true
    return fields.some((f) => f && String(f).toLowerCase().includes(query))
  }

  // Segregated collections matching real SQL records
  const filteredHospitals = sqlHospitals.filter((h) =>
    filterBySearch(h.hospital_name, h.city, h.address, h.phone_no),
  )

  const filteredDoctors = sqlDoctors.filter((d) =>
    filterBySearch(d.doctors_name, d.specialization, d.fees, d.hospital_name, d.doctor_email, d.doctor_phone),
  )

  const filteredAmbulances = sqlAmbulances.filter((a) =>
    filterBySearch(a.vehicle_number, a.type, a.status, a.driver_name, a.hospital_name),
  )

  const patientUsers = sqlUsers.filter(
    (u) => u.role === 'user' && filterBySearch(u.name, u.email, u.phone_number),
  )

  const hospitalUsers = sqlUsers.filter(
    (u) => u.role === 'hospital' && filterBySearch(u.name, u.email, u.phone_number),
  )

  const adminUsers = sqlUsers.filter(
    (u) => u.role === 'admin' && filterBySearch(u.name, u.email, u.phone_number),
  )

  return (
    <main className="app-main">
      <Link className="text-link" to="/dashboard" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to dashboard
      </Link>

      <div className="page-heading">
        <div className="eyebrow">Administration & Resource Management</div>
        <h1>Emergency Coordination Hub</h1>
        <p>Register hospitals, configure specialized medical staff, and dispatch ambulance fleet units.</p>
      </div>

      {/* Navigation Tabs */}
      <div className="admin-nav-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'hospitals'}
          className={`admin-tab-btn ${activeTab === 'hospitals' ? 'active' : ''}`}
          onClick={() => {
            setSelectedTab('hospitals')
            resetMessages()
          }}
        >
          <FiHome size={17} />
          <span>Hospitals</span>
          <span className="tab-badge">{sqlHospitals.length}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'doctors'}
          className={`admin-tab-btn ${activeTab === 'doctors' ? 'active' : ''}`}
          onClick={() => {
            setSelectedTab('doctors')
            resetMessages()
          }}
        >
          <FiActivity size={17} />
          <span>Doctors & Staff</span>
          <span className="tab-badge">{sqlDoctors.length}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ambulances'}
          className={`admin-tab-btn ${activeTab === 'ambulances' ? 'active' : ''}`}
          onClick={() => {
            setSelectedTab('ambulances')
            resetMessages()
          }}
        >
          <FiTruck size={17} />
          <span>Ambulances Fleet</span>
          <span className="tab-badge">{sqlAmbulances.length}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'blood'}
          className={`admin-tab-btn ${activeTab === 'blood' ? 'active' : ''}`}
          onClick={() => {
            setSelectedTab('blood')
            resetMessages()
          }}
        >
          <FiDroplet size={17} />
          <span>Blood Bank &amp; Requests</span>
          <span className="tab-badge">{sqlBloodBookings.length}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users'}
          className={`admin-tab-btn ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => {
            setSelectedTab('users')
            resetMessages()
          }}
        >
          <FiUsers size={17} />
          <span>User & Role Directory</span>
          <span className="tab-badge">{sqlUsers.length + sqlHospitals.length}</span>
        </button>
      </div>

      {/* Global Alerts */}
      {error && (
        <div className="form-alert" role="alert" style={{ marginBottom: 20 }}>
          <FiAlertCircle size={17} /> {error}
        </div>
      )}
      {success && (
        <div className="form-alert success" role="status" style={{ marginBottom: 20 }}>
          <FiCheck size={17} /> {success}
        </div>
      )}

      {/* TAB 1: HOSPITALS */}
      {activeTab === 'hospitals' && (
        <div className="registration-layout">
          <section className="form-panel">
            <div className="form-heading">
              <span className="feature-icon">
                <FiHome size={20} />
              </span>
              <span>
                <h2>Register Hospital Facility</h2>
                <p>Provide hospital location, emergency capabilities, and critical bed counts.</p>
              </span>
            </div>

            <form onSubmit={handleHospitalSubmit}>
              <div className="form-stack">
                <div className="field">
                  <label htmlFor="hosp-name">Hospital Name *</label>
                  <input
                    id="hosp-name"
                    type="text"
                    required
                    maxLength={150}
                    placeholder="e.g. City Central Trauma Center"
                    value={hospitalForm.hospital_name}
                    onChange={(e) => setHospitalForm({ ...hospitalForm, hospital_name: e.target.value })}
                  />
                </div>

                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="hosp-city">City *</label>
                    <input
                      id="hosp-city"
                      type="text"
                      required
                      maxLength={100}
                      placeholder="e.g. Metropolis"
                      value={hospitalForm.city}
                      onChange={(e) => setHospitalForm({ ...hospitalForm, city: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="hosp-phone">Emergency Phone No *</label>
                    <input
                      id="hosp-phone"
                      type="tel"
                      required
                      maxLength={15}
                      placeholder="+1 (555) 019-2831"
                      value={hospitalForm.phone_no}
                      onChange={(e) => setHospitalForm({ ...hospitalForm, phone_no: e.target.value })}
                    />
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="hosp-address">Street Address *</label>
                  <textarea
                    id="hosp-address"
                    required
                    placeholder="Full street address, district, and emergency arrival bay gate"
                    value={hospitalForm.address}
                    onChange={(e) => setHospitalForm({ ...hospitalForm, address: e.target.value })}
                  />
                </div>

                <div className="form-section-title">
                  <FiCompass size={16} /> GPS Geolocation Coordinates
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="hosp-lat">Latitude *</label>
                    <input
                      id="hosp-lat"
                      type="number"
                      step="any"
                      required
                      placeholder="28.6139"
                      value={hospitalForm.latitude}
                      onChange={(e) => setHospitalForm({ ...hospitalForm, latitude: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="hosp-lng">Longitude *</label>
                    <input
                      id="hosp-lng"
                      type="number"
                      step="any"
                      required
                      placeholder="77.2090"
                      value={hospitalForm.longitude}
                      onChange={(e) => setHospitalForm({ ...hospitalForm, longitude: e.target.value })}
                    />
                  </div>
                </div>

                <div className="form-section-title">
                  <FiActivity size={16} /> Bed Availability & Emergency Units
                </div>
                <div className="field-grid-3">
                  <div className="field">
                    <label htmlFor="hosp-total-beds">Total Beds *</label>
                    <input
                      id="hosp-total-beds"
                      type="number"
                      min={0}
                      required
                      value={hospitalForm.total_beds}
                      onChange={(e) => setHospitalForm({ ...hospitalForm, total_beds: parseInt(e.target.value, 10) || 0 })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="hosp-avail-beds">Available Beds</label>
                    <input
                      id="hosp-avail-beds"
                      type="number"
                      min={0}
                      value={hospitalForm.available_beds}
                      onChange={(e) =>
                        setHospitalForm({ ...hospitalForm, available_beds: parseInt(e.target.value, 10) || 0 })
                      }
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="hosp-icu-beds">ICU Beds Available</label>
                    <input
                      id="hosp-icu-beds"
                      type="number"
                      min={0}
                      value={hospitalForm.icu_beds_available}
                      onChange={(e) =>
                        setHospitalForm({ ...hospitalForm, icu_beds_available: parseInt(e.target.value, 10) || 0 })
                      }
                    />
                  </div>
                </div>

                <div className="form-section-title">
                  <FiDroplet size={16} /> Blood Donating Type Hospital
                </div>
                <div className="check-row">
                  <input
                    id="is-blood-bank"
                    type="checkbox"
                    checked={hospitalForm.is_blood_bank}
                    onChange={(e) => setHospitalForm({ ...hospitalForm, is_blood_bank: e.target.checked })}
                  />
                  <label htmlFor="is-blood-bank">This hospital operates a Blood Donation Centre (Blood Bank)</label>
                </div>

                {hospitalForm.is_blood_bank && (
                  <div className="admin-blood-form-grid">
                    {ALL_BLOOD_GROUPS.map((bg) => {
                      const cfg = hospitalForm.blood_groups[bg] || { enabled: false, price_per_litre: '1200' }
                      return (
                        <div key={bg} className="admin-blood-form-item-col">
                          <label className="check-row" style={{ margin: 0, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={cfg.enabled}
                              onChange={(e) =>
                                setHospitalForm((prev) => ({
                                  ...prev,
                                  blood_groups: {
                                    ...prev.blood_groups,
                                    [bg]: { ...cfg, enabled: e.target.checked },
                                  },
                                }))
                              }
                            />
                            <strong>{bg}</strong>
                          </label>
                          {cfg.enabled && (
                            <div className="blood-units-row">
                              <span>₹ / L</span>
                              <input
                                type="number"
                                min={0}
                                step="50"
                                aria-label={`${bg} price per litre`}
                                value={cfg.price_per_litre}
                                onChange={(e) =>
                                  setHospitalForm((prev) => ({
                                    ...prev,
                                    blood_groups: {
                                      ...prev.blood_groups,
                                      [bg]: { ...cfg, price_per_litre: e.target.value },
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="check-row" style={{ marginTop: 12 }}>
                  <input
                    id="has-er"
                    type="checkbox"
                    checked={hospitalForm.has_emergency_unit}
                    onChange={(e) => setHospitalForm({ ...hospitalForm, has_emergency_unit: e.target.checked })}
                  />
                  <label htmlFor="has-er">Facility has a 24/7 dedicated Emergency Response Unit</label>
                </div>

                <div className="check-row">
                  <input
                    id="is-active"
                    type="checkbox"
                    checked={hospitalForm.is_active}
                    onChange={(e) => setHospitalForm({ ...hospitalForm, is_active: e.target.checked })}
                  />
                  <label htmlFor="is-active">Hospital is active in triage routing</label>
                </div>
              </div>

              <div className="form-actions" style={{ marginTop: 24 }}>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setHospitalForm(initialHospital)}
                >
                  Reset
                </button>
                <button className="button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Registering...' : 'Save Hospital Details'}
                  {!isSubmitting && <FiPlus size={16} />}
                </button>
              </div>
            </form>
          </section>

          <aside className="side-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="feature-icon">
                <FiHome size={20} />
              </span>
              <button
                type="button"
                className="button-sync-small"
                onClick={triggerRefresh}
                title="Sync with SQL"
              >
                <FiRefreshCw size={13} className={isLoadingSql ? 'spin' : ''} /> Sync SQL
              </button>
            </div>
            <h3>Hospitals in Database ({sqlHospitals.length})</h3>
            <p>Live facilities registered in your PostgreSQL database:</p>

            <div className="recent-list-section">
              <ul className="recent-list">
                {sqlHospitals.map((h) => (
                  <li key={h.id} className="recent-item">
                    <div>
                      <strong>{h.hospital_name}</strong>
                      <small>{h.city} · {h.total_beds} Beds ({h.available_beds} Available · {h.icu_beds_available} ICU)</small>
                    </div>
                    <span className="recent-item-actions">
                      {h.has_emergency_unit && <span className="tag-emergency">ER</span>}
                      {renderDeleteControl('hospitals', h.id, h.hospital_name)}
                    </span>
                  </li>
                ))}
                {sqlHospitals.length === 0 && !isLoadingSql && (
                  <p className="no-records-note">No hospital facilities in SQL yet. Use the form to add one.</p>
                )}
              </ul>
            </div>
          </aside>
        </div>
      )}

      {/* TAB 2: DOCTORS */}
      {activeTab === 'doctors' && (
        <div className="registration-layout">
          <section className="form-panel">
            <div className="form-heading">
              <span className="feature-icon">
                <FiActivity size={20} />
              </span>
              <span>
                <h2>Register & Assign Doctors</h2>
                <p>Add medical specialists, assign hospital affiliations, and set duty availability.</p>
              </span>
            </div>

            <form onSubmit={handleDoctorSubmit}>
              <div className="form-stack">
                <div className="field">
                  <label htmlFor="doc-name">Doctor's Full Name *</label>
                  <input
                    id="doc-name"
                    type="text"
                    required
                    maxLength={300}
                    placeholder="e.g. Dr. Robert House, MD"
                    value={doctorForm.doctors_name}
                    onChange={(e) => setDoctorForm({ ...doctorForm, doctors_name: e.target.value })}
                  />
                </div>

                <div className="field">
                  <label htmlFor="doc-spec">Specialization *</label>
                  <select
                    id="doc-spec"
                    required
                    value={doctorForm.specialization}
                    onChange={(e) => setDoctorForm({ ...doctorForm, specialization: e.target.value })}
                  >
                    {specializations.map((spec) => (
                      <option key={spec} value={spec}>
                        {spec}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="doc-fees">Doctor Fee (INR) *</label>
                  <input
                    id="doc-fees"
                    type="number"
                    required
                    min={0}
                    max={9999}
                    step={1}
                    placeholder="e.g. 500"
                    value={doctorForm.fees}
                    onChange={(e) => setDoctorForm({ ...doctorForm, fees: e.target.value })}
                  />
                </div>

                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="doc-user-id">Linked User Account ID *</label>
                    <input
                      id="doc-user-id"
                      type="number"
                      required
                      min={1}
                      placeholder="User ID (from users table)"
                      value={doctorForm.user_id}
                      onChange={(e) => setDoctorForm({ ...doctorForm, user_id: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="doc-hosp-id">Assigned Hospital ID *</label>
                    <input
                      id="doc-hosp-id"
                      type="number"
                      required
                      min={1}
                      placeholder="Hospital ID (from hospitals table)"
                      value={doctorForm.hospital_id}
                      onChange={(e) => setDoctorForm({ ...doctorForm, hospital_id: e.target.value })}
                    />
                  </div>
                </div>

                <div className="form-section-title">
                  <FiDroplet size={16} /> Blood Donating Type Hospital
                </div>
                <div className="check-row">
                  <input
                    id="is-blood-bank"
                    type="checkbox"
                    checked={hospitalForm.is_blood_bank}
                    onChange={(e) => setHospitalForm({ ...hospitalForm, is_blood_bank: e.target.checked })}
                  />
                  <label htmlFor="is-blood-bank">This hospital operates a Blood Donation Centre (Blood Bank)</label>
                </div>

                {hospitalForm.is_blood_bank && (
                  <div className="admin-blood-form-grid">
                    {ALL_BLOOD_GROUPS.map((bg) => {
                      const cfg = hospitalForm.blood_groups[bg] || { enabled: false, price_per_litre: '1200' }
                      return (
                        <div key={bg} className="admin-blood-form-item-col">
                          <label className="check-row" style={{ margin: 0, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={cfg.enabled}
                              onChange={(e) =>
                                setHospitalForm((prev) => ({
                                  ...prev,
                                  blood_groups: {
                                    ...prev.blood_groups,
                                    [bg]: { ...cfg, enabled: e.target.checked },
                                  },
                                }))
                              }
                            />
                            <strong>{bg}</strong>
                          </label>
                          {cfg.enabled && (
                            <div className="blood-units-row">
                              <span>₹ / L</span>
                              <input
                                type="number"
                                min={0}
                                step="50"
                                aria-label={`${bg} price per litre`}
                                value={cfg.price_per_litre}
                                onChange={(e) =>
                                  setHospitalForm((prev) => ({
                                    ...prev,
                                    blood_groups: {
                                      ...prev.blood_groups,
                                      [bg]: { ...cfg, price_per_litre: e.target.value },
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="check-row" style={{ marginTop: 12 }}>
                  <input
                    id="is-available"
                    type="checkbox"
                    checked={doctorForm.is_available}
                    onChange={(e) => setDoctorForm({ ...doctorForm, is_available: e.target.checked })}
                  />
                  <label htmlFor="is-available">Physician is currently On-Duty and available for emergency triage</label>
                </div>
              </div>

              <div className="form-actions" style={{ marginTop: 24 }}>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setDoctorForm(initialDoctor)}
                >
                  Reset
                </button>
                <button className="button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Updating...' : 'Save Doctor Details'}
                  {!isSubmitting && <FiPlus size={16} />}
                </button>
              </div>
            </form>
          </section>

          <aside className="side-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="feature-icon">
                <FiUserCheck size={20} />
              </span>
              <button
                type="button"
                className="button-sync-small"
                onClick={triggerRefresh}
                title="Sync with SQL"
              >
                <FiRefreshCw size={13} className={isLoadingSql ? 'spin' : ''} /> Sync SQL
              </button>
            </div>
            <h3>Doctors in Database ({sqlDoctors.length})</h3>
            <p>Active clinical staff registered in PostgreSQL:</p>

            <div className="recent-list-section">
              <ul className="recent-list">
                {sqlDoctors.map((doc) => (
                  <li key={doc.id} className="recent-item">
                    <div>
                      <strong>{doc.doctors_name}</strong>
                      <small>
                        {doc.specialization} · ₹{doc.fees} · {doc.hospital_name || `Hospital #${doc.hospital_id}`}
                      </small>
                    </div>
                    <span className="recent-item-actions">
                      <span className={`status-pill ${doc.is_available ? 'online' : 'busy'}`}>
                        {doc.is_available ? 'Available' : 'Off-Duty'}
                      </span>
                      {renderDeleteControl('doctors', doc.id, doc.doctors_name)}
                    </span>
                  </li>
                ))}
                {sqlDoctors.length === 0 && !isLoadingSql && (
                  <p className="no-records-note">No doctors in SQL yet. Use the form to assign one.</p>
                )}
              </ul>
            </div>
          </aside>
        </div>
      )}

      {/* TAB 3: AMBULANCES */}
      {activeTab === 'ambulances' && (
        <div className="registration-layout">
          <section className="form-panel">
            <div className="form-heading">
              <span className="feature-icon">
                <FiTruck size={20} />
              </span>
              <span>
                <h2>Register Ambulance Vehicle</h2>
                <p>Register emergency vehicle fleet details, equipment rating, and assigned driver.</p>
              </span>
            </div>

            <form onSubmit={handleAmbulanceSubmit}>
              <div className="form-stack">
                <div className="field">
                  <label htmlFor="amb-veh">Vehicle Plate / Registration Number *</label>
                  <input
                    id="amb-veh"
                    type="text"
                    required
                    maxLength={20}
                    placeholder="e.g. WB40AB1234"
                    value={ambulanceForm.vehicle_number}
                    onChange={(e) => setAmbulanceForm({ ...ambulanceForm, vehicle_number: e.target.value })}
                  />
                </div>

                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="amb-type">Equipment Level / Type *</label>
                    <select
                      id="amb-type"
                      required
                      value={ambulanceForm.type}
                      onChange={(e) =>
                        setAmbulanceForm({
                          ...ambulanceForm,
                          type: e.target.value as 'basic' | 'advanced' | 'icu',
                        })
                      }
                    >
                      <option value="basic">Basic Life Support (BLS)</option>
                      <option value="advanced">Advanced Life Support (ALS)</option>
                      <option value="icu">Mobile Intensive Care Unit (MICU)</option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="amb-status">Fleet Operational Status *</label>
                    <select
                      id="amb-status"
                      required
                      value={ambulanceForm.status}
                      onChange={(e) =>
                        setAmbulanceForm({
                          ...ambulanceForm,
                          status: e.target.value as 'available' | 'busy' | 'maintenance',
                        })
                      }
                    >
                      <option value="available">Available / Ready</option>
                      <option value="busy">Busy / On Emergency Run</option>
                      <option value="maintenance">Maintenance / Standby</option>
                    </select>
                  </div>
                </div>

                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="amb-driver">Assigned Driver User ID</label>
                    <input
                      id="amb-driver"
                      type="number"
                      min={1}
                      placeholder="e.g. 63 (from users table)"
                      value={ambulanceForm.driver_id}
                      onChange={(e) => setAmbulanceForm({ ...ambulanceForm, driver_id: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="amb-hosp">Base Hospital ID</label>
                    <input
                      id="amb-hosp"
                      type="number"
                      min={1}
                      placeholder="e.g. 1 (Apollo Hospital)"
                      value={ambulanceForm.hospital_id}
                      onChange={(e) => setAmbulanceForm({ ...ambulanceForm, hospital_id: e.target.value })}
                    />
                  </div>
                </div>

                <div className="form-section-title">
                  <FiCompass size={16} /> Current GPS Location
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="amb-lat">Current Latitude</label>
                    <input
                      id="amb-lat"
                      type="number"
                      step="any"
                      placeholder="23.5204"
                      value={ambulanceForm.current_latitude}
                      onChange={(e) => setAmbulanceForm({ ...ambulanceForm, current_latitude: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="amb-lng">Current Longitude</label>
                    <input
                      id="amb-lng"
                      type="number"
                      step="any"
                      placeholder="87.3119"
                      value={ambulanceForm.current_longitude}
                      onChange={(e) => setAmbulanceForm({ ...ambulanceForm, current_longitude: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              <div className="form-actions" style={{ marginTop: 24 }}>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setAmbulanceForm(initialAmbulance)}
                >
                  Reset
                </button>
                <button className="button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Updating...' : 'Save Ambulance Unit'}
                  {!isSubmitting && <FiPlus size={16} />}
                </button>
              </div>
            </form>
          </section>

          <aside className="side-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="feature-icon">
                <FiTruck size={20} />
              </span>
              <button
                type="button"
                className="button-sync-small"
                onClick={triggerRefresh}
                title="Sync with SQL"
              >
                <FiRefreshCw size={13} className={isLoadingSql ? 'spin' : ''} /> Sync SQL
              </button>
            </div>
            <h3>Ambulances in Database ({sqlAmbulances.length})</h3>
            <p>Emergency fleet units registered in PostgreSQL:</p>

            <div className="recent-list-section">
              <ul className="recent-list">
                {sqlAmbulances.map((amb) => (
                  <li key={amb.id} className="recent-item">
                    <div>
                      <strong>{amb.vehicle_number}</strong>
                      <small>
                        {amb.type.toUpperCase()} · Driver: {amb.driver_name || `User #${amb.driver_id}`}
                      </small>
                    </div>
                    <span className="recent-item-actions">
                      <span className={`status-pill ${amb.status === 'available' ? 'online' : 'busy'}`}>
                        {amb.status}
                      </span>
                      {renderDeleteControl('ambulances', amb.id, amb.vehicle_number)}
                    </span>
                  </li>
                ))}
                {sqlAmbulances.length === 0 && !isLoadingSql && (
                  <p className="no-records-note">No ambulance units in SQL yet. Use the form to register one.</p>
                )}
              </ul>
            </div>
          </aside>
        </div>
      )}

      {/* TAB 4: BLOOD BANK INVENTORY & BOOKINGS */}
      {activeTab === 'blood' && (
        <div className="form-stack">
          <section className="form-panel" style={{ width: '100%' }}>
            <div className="form-heading" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                <span className="feature-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>
                  <FiDroplet size={20} />
                </span>
                <div>
                  <h2>Blood Donation Hospitals &amp; Blood Groups</h2>
                  <p>Mark whether a hospital is a Blood Donating Hospital, add supported blood groups, and set price per litre (₹ / L).</p>
                </div>
              </div>

              <select
                aria-label="Select hospital for blood stock management"
                className="doctor-profile-select"
                value={selectedBloodHospitalId ?? ''}
                onChange={(e) => setSelectedBloodHospitalId(Number(e.target.value))}
              >
                {sqlHospitals.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.hospital_name} ({h.city}) {h.is_blood_bank ? '· Blood Bank' : ''}
                  </option>
                ))}
              </select>
            </div>

            {selectedBloodHospitalId && (
              <div style={{ marginTop: 16 }}>
                <BloodInventoryManager
                  mode={isAdmin ? 'admin' : 'hospital'}
                  hospitalId={selectedBloodHospitalId}
                  hospitalName={sqlHospitals.find((h) => h.id === selectedBloodHospitalId)?.hospital_name}
                  isBloodBank={Boolean(sqlHospitals.find((h) => h.id === selectedBloodHospitalId)?.is_blood_bank)}
                  inventory={sqlHospitals.find((h) => h.id === selectedBloodHospitalId)?.blood_inventory || []}
                  onUpdated={triggerRefresh}
                />
              </div>
            )}
          </section>

          <section className="form-panel" style={{ width: '100%' }}>
            <div className="form-heading" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                <span className="feature-icon">
                  <FiUsers size={20} />
                </span>
                <div>
                  <h2>Blood Donation Request Bookings ({sqlBloodBookings.length})</h2>
                  <p>All patient, contact person, address, and prescription details submitted by users.</p>
                </div>
              </div>

              <button
                type="button"
                className="button button-secondary"
                onClick={triggerRefresh}
                style={{ gap: 7 }}
              >
                <FiRefreshCw size={15} className={isLoadingSql ? 'spin' : ''} /> Refresh
              </button>
            </div>

            <div className="table-responsive" style={{ marginTop: 14 }}>
              <table className="user-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Patient Name &amp; Address</th>
                    <th>Blood Group</th>
                    <th>Donation Centre &amp; Phone</th>
                    <th>Contact Person &amp; Phone</th>
                    <th>Doctor&apos;s Prescription</th>
                    <th>Status</th>
                    {isAdmin && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {sqlBloodBookings.map((b) => (
                    <tr key={b.id}>
                      <td>#{b.id}</td>
                      <td>
                        <strong>{b.patient_name}</strong>
                        <small style={{ display: 'block', color: 'var(--muted)' }}>{b.patient_address}</small>
                        {b.booked_by_name && (
                          <small style={{ display: 'block', color: 'var(--teal-dark)', fontSize: 11 }}>
                            Submitted by: {b.booked_by_name}
                          </small>
                        )}
                      </td>
                      <td>
                        <span className="blood-group-chip available">
                          <strong>{b.blood_group}</strong>
                        </span>
                      </td>
                      <td>
                        <strong>{b.hospital_name || `Hospital #${b.hospital_id}`}</strong>
                        <small style={{ display: 'block', color: 'var(--muted)' }}>
                          {b.hospital_city} {b.hospital_phone ? `· ${b.hospital_phone}` : ''}
                        </small>
                      </td>
                      <td>
                        <strong>{b.contact_person_name}</strong>
                        <small style={{ display: 'block', color: 'var(--teal)', fontWeight: 700 }}>
                          {b.contact_person_phone}
                        </small>
                      </td>
                      <td>
                        {b.prescription_photo?.startsWith('data:image/') && (
                          <img
                            src={b.prescription_photo}
                            alt={`Prescription #${b.id}`}
                            className="prescription-thumb-mini"
                          />
                        )}
                        <div style={{ marginTop: 4 }}>
                          <CopyLinkAction
                            url={b.prescription_photo}
                            fallbackApiPath={`/api/blood-banks/bookings/${b.id}/prescription`}
                            label="Copy Link"
                          />
                        </div>
                      </td>
                      <td>
                        <select
                          aria-label={`Status for blood booking #${b.id}`}
                          className="doctor-profile-select"
                          value={b.status}
                          onChange={async (e) => {
                            const nextStatus = e.target.value
                            resetMessages()
                            try {
                              const token = getAuthToken()
                              await api.patch(
                                `/api/blood-banks/bookings/${b.id}/status`,
                                { status: nextStatus },
                                { headers: token ? { Authorization: `Bearer ${token}` } : {} }
                              )
                              setSuccess(`Blood booking #${b.id} updated to ${nextStatus}`)
                              triggerRefresh()
                            } catch (err) {
                              setError(getApiError(err))
                            }
                          }}
                        >
                          <option value="PENDING">PENDING</option>
                          <option value="APPROVED">APPROVED</option>
                          <option value="COMPLETED">COMPLETED</option>
                          <option value="REJECTED">REJECTED</option>
                        </select>
                      </td>
                      {isAdmin && <td>{renderDeleteControl('blood-bookings', b.id, `${b.patient_name} (${b.blood_group})`)}</td>}
                    </tr>
                  ))}
                  {sqlBloodBookings.length === 0 && (
                    <tr>
                      <td colSpan={isAdmin ? 8 : 7} className="empty-table-cell">
                        No blood donation request bookings recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 5: SEGREGATED USER & ROLE DIRECTORY (REAL SQL DATA) */}
      {activeTab === 'users' && (
        <section className="form-panel" style={{ width: '100%' }}>
          <div className="form-heading" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              <span className="feature-icon">
                <FiUsers size={20} />
              </span>
              <div>
                <h2>User & Role Directory (Live PostgreSQL Records)</h2>
                <p>Segregated directory of all facilities, clinical staff, ambulance units, and user accounts stored in SQL.</p>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button
                type="button"
                className="button button-secondary"
                onClick={triggerRefresh}
                style={{ gap: 7 }}
              >
                <FiRefreshCw size={15} className={isLoadingSql ? 'spin' : ''} />
                {isLoadingSql ? 'Syncing SQL...' : 'Refresh from SQL'}
              </button>

              <Link className="button button-small" to="/signup">
                <FiPlus size={15} /> Create User Account
              </Link>
            </div>
          </div>

          {sqlError && (
            <div className="form-alert" role="alert" style={{ margin: '14px 0' }}>
              <FiAlertCircle size={16} /> Notice: {sqlError} (Make sure your PostgreSQL server is running).
            </div>
          )}

          {/* Role Summary Metrics Strip */}
          <div className="role-summary-strip">
            <div
              className={`role-stat-card ${activeRoleCategory === 'hospital' ? 'active' : ''}`}
              onClick={() => setActiveRoleCategory('hospital')}
            >
              <div className="role-icon-box hospital">
                <FiHome size={18} />
              </div>
              <div>
                <strong>{sqlHospitals.length}</strong>
                <span>Hospital Facilities</span>
              </div>
            </div>

            <div
              className={`role-stat-card ${activeRoleCategory === 'doctor' ? 'active' : ''}`}
              onClick={() => setActiveRoleCategory('doctor')}
            >
              <div className="role-icon-box doctor">
                <FiActivity size={18} />
              </div>
              <div>
                <strong>{sqlDoctors.length}</strong>
                <span>Doctors & Staff</span>
              </div>
            </div>

            <div
              className={`role-stat-card ${activeRoleCategory === 'driver' ? 'active' : ''}`}
              onClick={() => setActiveRoleCategory('driver')}
            >
              <div className="role-icon-box driver">
                <FiTruck size={18} />
              </div>
              <div>
                <strong>{sqlAmbulances.length}</strong>
                <span>Ambulances & Fleet</span>
              </div>
            </div>

            <div
              className={`role-stat-card ${activeRoleCategory === 'user' ? 'active' : ''}`}
              onClick={() => setActiveRoleCategory('user')}
            >
              <div className="role-icon-box user">
                <FiUser size={18} />
              </div>
              <div>
                <strong>{patientUsers.length + sqlPatients.length}</strong>
                <span>Patients & Users</span>
              </div>
            </div>

            <div
              className={`role-stat-card ${activeRoleCategory === 'admin' ? 'active' : ''}`}
              onClick={() => setActiveRoleCategory('admin')}
            >
              <div className="role-icon-box admin">
                <FiShield size={18} />
              </div>
              <div>
                <strong>{adminUsers.length}</strong>
                <span>Administrators</span>
              </div>
            </div>
          </div>

          {/* Search & Segregation Filters */}
          <div className="user-management-controls">
            <div className="search-field-wrap">
              <FiSearch size={16} />
              <input
                type="text"
                placeholder="Search SQL records by name, city, email, phone, or vehicle plate..."
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
              />
            </div>

            <div className="role-category-pills">
              <button
                type="button"
                className={`category-pill ${activeRoleCategory === 'all' ? 'active' : ''}`}
                onClick={() => setActiveRoleCategory('all')}
              >
                All Directory Records
              </button>
              <button
                type="button"
                className={`category-pill ${activeRoleCategory === 'hospital' ? 'active' : ''}`}
                onClick={() => setActiveRoleCategory('hospital')}
              >
                Hospitals & Facilities ({filteredHospitals.length})
              </button>
              <button
                type="button"
                className={`category-pill ${activeRoleCategory === 'doctor' ? 'active' : ''}`}
                onClick={() => setActiveRoleCategory('doctor')}
              >
                Doctors ({filteredDoctors.length})
              </button>
              <button
                type="button"
                className={`category-pill ${activeRoleCategory === 'driver' ? 'active' : ''}`}
                onClick={() => setActiveRoleCategory('driver')}
              >
                Ambulance Fleet & Drivers ({filteredAmbulances.length})
              </button>
              <button
                type="button"
                className={`category-pill ${activeRoleCategory === 'user' ? 'active' : ''}`}
                onClick={() => setActiveRoleCategory('user')}
              >
                Patients & Users ({patientUsers.length})
              </button>
              <button
                type="button"
                className={`category-pill ${activeRoleCategory === 'admin' ? 'active' : ''}`}
                onClick={() => setActiveRoleCategory('admin')}
              >
                Admins ({adminUsers.length})
              </button>
            </div>
          </div>

          {/* SEGREGATED SECTION 1: HOSPITAL FACILITIES & STAFF (REAL SQL HOSPITALS) */}
          {(activeRoleCategory === 'all' || activeRoleCategory === 'hospital') && (
            <div className="segregated-role-block">
              <div className="segregated-header">
                <div className="title-group">
                  <span className="role-icon-badge hospital">
                    <FiHome size={16} />
                  </span>
                  <div>
                    <h3>Hospital Facilities & Administration ({filteredHospitals.length})</h3>
                    <p>Hospitals, trauma facilities, bed availability, and ICU units stored in PostgreSQL.</p>
                  </div>
                </div>
              </div>

              <div className="table-responsive">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Hospital ID</th>
                      <th>Facility Name</th>
                      <th>City & District</th>
                      <th>Emergency Contact Phone</th>
                      <th>Bed Capacity</th>
                      <th>ICU Units</th>
                      <th>ER Service</th>
                      <th>Status</th>
                      {isAdmin && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHospitals.map((h) => (
                      <tr key={h.id}>
                        <td>#{h.id}</td>
                        <td>
                          <div className="user-cell">
                            <span className="user-avatar-sm hospital">{h.hospital_name[0]}</span>
                            <div>
                              <strong>{h.hospital_name}</strong>
                              <small style={{ display: 'block', color: 'var(--muted)', fontSize: 11.5 }}>
                                {h.address}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td>{h.city}</td>
                        <td>
                          <a href={`tel:${h.phone_no}`} style={{ color: 'var(--teal)', fontWeight: 700, textDecoration: 'none' }}>
                            {h.phone_no}
                          </a>
                        </td>
                        <td>
                          <div className="mini-profile-tag">
                            <strong>{h.total_beds} Total Beds</strong>
                            <small>{h.available_beds} Available for admission</small>
                          </div>
                        </td>
                        <td>
                          <span className="stat-pill rose">
                            <strong>{h.icu_beds_available}</strong> ICU Beds
                          </span>
                        </td>
                        <td>
                          {h.has_emergency_unit ? (
                            <span className="tag-emergency">24/7 ER Ready</span>
                          ) : (
                            <span style={{ color: 'var(--muted)', fontSize: 12 }}>Standard Care</span>
                          )}
                        </td>
                        <td>
                          <span className={`status-pill ${h.is_active ? 'online' : 'offline'}`}>
                            {h.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        {isAdmin && <td>{renderDeleteControl('hospitals', h.id, h.hospital_name)}</td>}
                      </tr>
                    ))}
                    {filteredHospitals.length === 0 && (
                      <tr>
                        <td colSpan={isAdmin ? 9 : 8} className="empty-table-cell">
                          No hospital facilities found in database. Use the "Hospitals" tab to register one.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Show linked hospital role accounts if any exist */}
              {hospitalUsers.length > 0 && (
                <div style={{ marginTop: 18, borderTop: '1px dashed var(--line)', paddingTop: 14 }}>
                  <h4 style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>
                    Hospital Staff Accounts ({hospitalUsers.length}):
                  </h4>
                  <div className="table-responsive">
                    <table className="user-table">
                      <thead>
                        <tr>
                          <th>Account ID</th>
                          <th>Representative</th>
                          <th>Email</th>
                          <th>Phone</th>
                          <th>Role</th>
                          {isAdmin && <th>Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {hospitalUsers.map((u) => (
                          <tr key={u.id}>
                            <td>#{u.id}</td>
                            <td>{u.name}</td>
                            <td>{u.email}</td>
                            <td>{u.phone_number}</td>
                            <td><span className="role-chip role-hospital">Hospital Staff</span></td>
                            {isAdmin && <td>{renderDeleteControl('users', u.id, u.name, user?.id === u.id)}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SEGREGATED SECTION 2: DOCTORS & CLINICAL STAFF */}
          {(activeRoleCategory === 'all' || activeRoleCategory === 'doctor') && (
            <div className="segregated-role-block">
              <div className="segregated-header">
                <div className="title-group">
                  <span className="role-icon-badge doctor">
                    <FiActivity size={16} />
                  </span>
                  <div>
                    <h3>Doctors & Clinical Staff ({filteredDoctors.length})</h3>
                    <p>Physicians, emergency triage specialists, and their affiliated hospital facilities.</p>
                  </div>
                </div>
              </div>

              <div className="table-responsive">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Doctor ID</th>
                      <th>Doctor's Full Name</th>
                      <th>Specialization</th>
                      <th>Affiliated Hospital</th>
                      <th>Linked User ID</th>
                      <th>Contact Phone</th>
                      <th>Doctor Fee</th>
                      <th>Duty Availability</th>
                      {isAdmin && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDoctors.map((doc) => {
                      const userAccount = sqlUsers.find((u) => u.id === doc.user_id)
                      const phone = doc.doctor_phone || userAccount?.phone_number || 'N/A'
                      return (
                        <tr key={doc.id}>
                          <td>#{doc.id}</td>
                          <td>
                            <div className="user-cell">
                              <span className="user-avatar-sm doctor">{doc.doctors_name[0]}</span>
                              <div>
                                <strong>{doc.doctors_name}</strong>
                                {doc.doctor_email && (
                                  <small style={{ display: 'block', color: 'var(--muted)', fontSize: 11.5 }}>
                                    {doc.doctor_email}
                                  </small>
                                )}
                                <small style={{ display: 'block', color: 'var(--teal-dark)', fontSize: 11, fontWeight: 700 }}>
                                  {doc.no_of_patients_booked ?? 0} patient(s) booked
                                </small>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="stat-pill teal">
                              <strong>{doc.specialization}</strong>
                            </span>
                          </td>
                          <td>
                            <strong>{doc.hospital_name || (doc.hospital_id ? `Hospital #${doc.hospital_id}` : 'General Triage')}</strong>
                          </td>
                          <td>User Account #{doc.user_id}</td>
                          <td>{phone}</td>
                          <td>₹{doc.fees}</td>
                          <td>
                            <span className={`status-pill ${doc.is_available ? 'online' : 'busy'}`}>
                              {doc.is_available ? '● On-Duty Available' : '○ Off-Duty'}
                            </span>
                          </td>
                          {isAdmin && <td>{renderDeleteControl('doctors', doc.id, doc.doctors_name)}</td>}
                        </tr>
                      )
                    })}
                    {filteredDoctors.length === 0 && (
                      <tr>
                        <td colSpan={isAdmin ? 9 : 8} className="empty-table-cell">
                          No doctors found in database. Use the "Doctors & Staff" tab to assign one.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SEGREGATED SECTION 3: AMBULANCE FLEET & DRIVERS */}
          {(activeRoleCategory === 'all' || activeRoleCategory === 'driver') && (
            <div className="segregated-role-block">
              <div className="segregated-header">
                <div className="title-group">
                  <span className="role-icon-badge driver">
                    <FiTruck size={16} />
                  </span>
                  <div>
                    <h3>Ambulance Fleet & Assigned Drivers ({filteredAmbulances.length})</h3>
                    <p>Emergency transit fleet vehicles, GPS telemetry, and driver personnel.</p>
                  </div>
                </div>
              </div>

              <div className="table-responsive">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Unit ID</th>
                      <th>Vehicle Plate No.</th>
                      <th>Equipment Rating</th>
                      <th>Assigned Driver</th>
                      <th>Driver Mobile</th>
                      <th>Driver Email</th>
                      <th>Base Hospital</th>
                      <th>Current GPS</th>
                      <th>Fleet Status</th>
                      {isAdmin && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAmbulances.map((amb) => {
                      const driverAccount = sqlUsers.find((u) => u.id === amb.driver_id)
                      const driverName = amb.driver_name || driverAccount?.name || (amb.driver_id ? `Driver #${amb.driver_id}` : 'Unassigned')
                      const driverPhone = amb.driver_phone || driverAccount?.phone_number || 'N/A'
                      const driverEmail = amb.driver_email || driverAccount?.email || 'N/A'
                      return (
                        <tr key={amb.id}>
                          <td>#{amb.id}</td>
                          <td>
                            <div className="user-cell">
                              <span className="user-avatar-sm driver">
                                <FiTruck size={14} />
                              </span>
                              <strong>{amb.vehicle_number}</strong>
                            </div>
                          </td>
                          <td>
                            <span className="stat-pill">
                              <strong>{amb.type.toUpperCase()}</strong>
                            </span>
                          </td>
                          <td>
                            <strong>{driverName}</strong>
                          </td>
                          <td>{driverPhone}</td>
                          <td>{driverEmail}</td>
                          <td>
                            {amb.hospital_name || (amb.hospital_id ? `Hospital #${amb.hospital_id}` : 'Central Dispatch')}
                          </td>
                          <td>
                            <small style={{ color: '#495d6c', fontFamily: 'monospace' }}>
                              {amb.current_latitude && amb.current_longitude
                                ? `${amb.current_latitude}, ${amb.current_longitude}`
                                : 'Coordinates Pending'}
                            </small>
                          </td>
                          <td>
                            <span className={`status-pill ${amb.status === 'available' ? 'online' : amb.status === 'busy' ? 'busy' : 'offline'}`}>
                              {amb.status.toUpperCase()}
                            </span>
                          </td>
                          {isAdmin && <td>{renderDeleteControl('ambulances', amb.id, amb.vehicle_number)}</td>}
                        </tr>
                      )
                    })}
                    {filteredAmbulances.length === 0 && (
                      <tr>
                        <td colSpan={isAdmin ? 10 : 9} className="empty-table-cell">
                          No ambulance units found in database. Use the "Ambulances Fleet" tab to register one.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SEGREGATED SECTION 4: PATIENTS & USERS */}
          {(activeRoleCategory === 'all' || activeRoleCategory === 'user') && (
            <div className="segregated-role-block">
              <div className="segregated-header">
                <div className="title-group">
                  <span className="role-icon-badge user">
                    <FiUser size={16} />
                  </span>
                  <div>
                    <h3>Patients & Registered Users ({patientUsers.length})</h3>
                    <p>Citizens and registered patients eligible for emergency intake and clinical care.</p>
                  </div>
                </div>
              </div>

              <div className="table-responsive">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>User ID</th>
                      <th>Full Name</th>
                      <th>Email Address</th>
                      <th>Phone Number</th>
                      <th>Role</th>
                      <th>Associated Patient Profile</th>
                      <th>Appointed Doctor</th>
                      <th>Status</th>
                      {isAdmin && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {patientUsers.map((u) => {
                      const patientProfile = sqlPatients.find((p) => p.user_id === u.id || p.created_by === u.id)
                      return (
                        <tr key={u.id}>
                          <td>#{u.id}</td>
                          <td>
                            <div className="user-cell">
                              <span className="user-avatar-sm user">{u.name[0]}</span>
                              <strong>{u.name}</strong>
                            </div>
                          </td>
                          <td>{u.email}</td>
                          <td>{u.phone_number}</td>
                          <td>
                            <span className="role-chip role-user">USER / PATIENT</span>
                          </td>
                          <td>
                            {patientProfile ? (
                              <div className="mini-profile-tag">
                                <strong>{patientProfile.patient_name}</strong>
                                <small>Blood: {patientProfile.blood_group || 'N/A'} · Contact: {patientProfile.emergency_contact_name}</small>
                              </div>
                            ) : (
                              <span style={{ color: 'var(--muted)', fontSize: 12 }}>No patient form submitted</span>
                            )}
                          </td>
                          <td>
                            {patientProfile?.doctor_name ? (
                              <div className="mini-profile-tag">
                                <strong style={{ color: 'var(--teal-dark)' }}>👨‍⚕️ {patientProfile.doctor_name}</strong>
                                <small>{patientProfile.doctor_specialization || 'Consultant'} · {patientProfile.hospital_name || 'Hospital'}</small>
                              </div>
                            ) : (
                              <span style={{ color: 'var(--muted)', fontSize: 12 }}>No doctor appointed</span>
                            )}
                          </td>
                          <td>
                            <span className={`status-pill ${u.is_active ? 'online' : 'offline'}`}>
                              {u.is_active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          {isAdmin && <td>{renderDeleteControl('users', u.id, u.name, user?.id === u.id)}</td>}
                        </tr>
                      )
                    })}
                    {patientUsers.length === 0 && (
                      <tr>
                        <td colSpan={isAdmin ? 9 : 8} className="empty-table-cell">
                          No users with role "user" found in database.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SEGREGATED SECTION 5: SYSTEM ADMINISTRATORS */}
          {(activeRoleCategory === 'all' || activeRoleCategory === 'admin') && (
            <div className="segregated-role-block">
              <div className="segregated-header">
                <div className="title-group">
                  <span className="role-icon-badge admin">
                    <FiShield size={16} />
                  </span>
                  <div>
                    <h3>System Administrators ({adminUsers.length})</h3>
                    <p>Superusers with full authority over resources, routing, and system config.</p>
                  </div>
                </div>
              </div>

              <div className="table-responsive">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Admin ID</th>
                      <th>Administrator Name</th>
                      <th>Email Address</th>
                      <th>Phone Number</th>
                      <th>Permissions</th>
                      <th>Account Status</th>
                      {isAdmin && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {adminUsers.map((u) => (
                      <tr key={u.id}>
                        <td>#{u.id}</td>
                        <td>
                          <div className="user-cell">
                            <span className="user-avatar-sm admin">{u.name[0]}</span>
                            <strong>{u.name}</strong>
                          </div>
                        </td>
                        <td>{u.email}</td>
                        <td>{u.phone_number}</td>
                        <td>
                          <span className="role-chip role-admin">Full System Access</span>
                        </td>
                        <td>
                          <span className={`status-pill ${u.is_active ? 'online' : 'offline'}`}>
                            <FiCheckCircle size={13} /> Verified
                          </span>
                        </td>
                        {isAdmin && <td>{renderDeleteControl('users', u.id, u.name, user?.id === u.id)}</td>}
                      </tr>
                    ))}
                    {adminUsers.length === 0 && (
                      <tr>
                        <td colSpan={isAdmin ? 7 : 6} className="empty-table-cell">
                          No admin accounts found in database.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </main>
  )
}
