import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  FiActivity,
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiCheckCircle,
  FiDroplet,
  FiHome,
  FiNavigation,
  FiPlus,
  FiRefreshCw,
  FiTruck,
  FiUserCheck,
  FiUsers,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { BloodInventoryManager, type BloodInventoryItem } from '../components/BloodInventoryManager'
import { CopyLinkAction } from '../components/CopyLinkAction'
import { getAuthToken } from '../context/authStorage'
import { useSocket } from '../hooks/useSocket'

type HospitalItem = {
  id: number
  hospital_name: string
  city: string
  address: string
  is_blood_bank?: boolean
  blood_inventory?: BloodInventoryItem[]
}

type BloodBookingItem = {
  id: number
  hospital_id: number
  blood_group: string
  patient_name: string
  contact_person_name: string
  contact_person_phone: string
  patient_address: string
  prescription_photo: string
  status: string
  created_at: string
}

type BedItem = {
  id: number
  hospital_id: number
  bed_type: 'GENERAL' | 'ICU' | 'EMERGENCY' | 'OXYGEN'
  total_count: number
  available_count: number
  reserved_count: number
  occupied_count: number
  status: 'AVAILABLE' | 'RESERVED' | 'OCCUPIED' | 'MAINTENANCE'
}

type IncomingBooking = {
  id: number
  patient_id?: number | null
  patient_name: string
  age?: number | null
  gender?: string | null
  contact_phone: string
  emergency_type: string
  symptoms?: string | null
  pickup_address: string
  bed_type: string
  status: string
  notes?: string | null
  vehicle_number?: string | null
  ambulance_type?: string | null
  driver_name?: string | null
  driver_phone?: string | null
  created_at: string
}

type BedReservation = {
  id: number
  booking_id: number
  bed_type: string
  quantity: number
  status: string
  reserved_at: string
  patient_name?: string
  emergency_type?: string
  booking_status?: string
}

type IpdAdmission = {
  id: number
  booking_id?: number | null
  patient_id: number
  hospital_id: number
  bed_id: number
  admission_source: string
  admitted_at: string
  discharged_at?: string | null
  status: 'ADMITTED' | 'DISCHARGED' | 'TRANSFERRED'
  notes?: string | null
  patient_name: string
  gender?: string
  blood_group?: string | null
  emergency_contact_phone?: string
  hospital_name?: string
  bed_type?: string
  attending_doctor_name?: string | null
  emergency_type?: string | null
}

type OpdPatientOption = {
  id: number
  patient_name: string
  doctor_id?: number | null
}

export function HospitalIpdDeskPage() {
  const { socket, isConnected } = useSocket()

  const [hospitals, setHospitals] = useState<HospitalItem[]>([])
  const [selectedHospitalId, setSelectedHospitalId] = useState<number>(1)
  const [incomingBookings, setIncomingBookings] = useState<IncomingBooking[]>([])
  const [reservations, setReservations] = useState<BedReservation[]>([])
  const [beds, setBeds] = useState<BedItem[]>([])
  const [admissions, setAdmissions] = useState<IpdAdmission[]>([])
  const [opdPatients, setOpdPatients] = useState<OpdPatientOption[]>([])
  const [bloodBookings, setBloodBookings] = useState<BloodBookingItem[]>([])

  // OPD referral admission state
  const [refPatientId, setRefPatientId] = useState<string>('')
  const [refBedType, setRefBedType] = useState<'GENERAL' | 'ICU' | 'EMERGENCY' | 'OXYGEN'>('GENERAL')
  const [refNotes, setRefNotes] = useState('')

  const [activeTab, setActiveTab] = useState<'incoming' | 'beds' | 'admissions' | 'blood'>('incoming')
  const [isLoading, setIsLoading] = useState(true)
  const [isActionLoading, setIsActionLoading] = useState(false)
  const [error, setError] = useState('')
  const [notification, setNotification] = useState('')

  const showToast = (msg: string) => {
    setNotification(msg)
    window.setTimeout(() => {
      setNotification((prev) => (prev === msg ? '' : prev))
    }, 3500)
  }

  const fetchDeskData = useCallback(async () => {
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}

      const hospRes = await api.get<{ hospitals: HospitalItem[] }>('/api/admin/hospitals', { headers })
      const hospList = hospRes.data.hospitals || []
      setHospitals(hospList)

      const activeHospId =
        hospList.some((h) => h.id === selectedHospitalId)
          ? selectedHospitalId
          : hospList[0]?.id || 1

      if (activeHospId !== selectedHospitalId) {
        setSelectedHospitalId(activeHospId)
      }

      const [incRes, admRes, patRes, bloodRes] = await Promise.all([
        api.get<{
          incomingBookings: IncomingBooking[]
          reservations: BedReservation[]
          beds: BedItem[]
        }>(`/api/eme_book/hospitals/${activeHospId}/incoming`, { headers }),
        api.get<{ admissions: IpdAdmission[] }>('/api/eme_book/ipd/admissions', { headers }),
        api.get<{ patients: OpdPatientOption[] }>('/api/admin/patients', { headers }),
        api.get<{ bookings: BloodBookingItem[] }>(`/api/blood-banks/bookings?hospitalId=${activeHospId}`, {
          headers,
        }),
      ])

      setError('')
      setIncomingBookings(incRes.data.incomingBookings || [])
      setReservations(incRes.data.reservations || [])
      setBeds(incRes.data.beds || [])
      setAdmissions(admRes.data.admissions || [])
      setOpdPatients(patRes.data.patients || [])
      setBloodBookings(bloodRes.data.bookings || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsLoading(false)
    }
  }, [selectedHospitalId])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void fetchDeskData()
    }, 0)
    return () => window.clearTimeout(id)
  }, [fetchDeskData])

  useEffect(() => {
    if (!socket) return
    socket.emit('subscribe_hospital', selectedHospitalId)

    const onHospitalEvent = () => {
      void fetchDeskData()
    }

    socket.on('hospital_emergency_updated', onHospitalEvent)
    socket.on('emergency_system_updated', onHospitalEvent)

    return () => {
      socket.emit('unsubscribe_hospital', selectedHospitalId)
      socket.off('hospital_emergency_updated', onHospitalEvent)
      socket.off('emergency_system_updated', onHospitalEvent)
    }
  }, [socket, selectedHospitalId, fetchDeskData])

  const handleMarkArrived = async (bookingId: number) => {
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.patch(
        `/api/eme_book/bookings/${bookingId}/status`,
        { status: 'ARRIVED_HOSPITAL' },
        { headers }
      )
      showToast(`Booking #${bookingId} marked ARRIVED_HOSPITAL`)
      await fetchDeskData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const handleAdmitPatient = async (bookingId: number) => {
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(`/api/eme_book/bookings/${bookingId}/admit`, {}, { headers })
      showToast(`Booking #${bookingId} converted to IPD Admission & Bed marked OCCUPIED`)
      await fetchDeskData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const handleBedAdjustment = async (bed: BedItem, deltaAvailable: number, nextStatus?: BedItem['status']) => {
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const updatedAvail = Math.max(0, bed.available_count + deltaAvailable)
      await api.patch(
        `/api/eme_book/beds/${bed.id}`,
        {
          available_count: updatedAvail,
          ...(nextStatus ? { status: nextStatus } : {}),
        },
        { headers }
      )
      showToast(`${bed.bed_type} bed inventory updated`)
      await fetchDeskData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const handleDirectOpdAdmission = async (e: FormEvent) => {
    e.preventDefault()
    if (!refPatientId) return
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(
        '/api/eme_book/ipd/admissions',
        {
          patientId: Number(refPatientId),
          hospitalId: selectedHospitalId,
          bedType: refBedType,
          notes: refNotes || 'OPD Doctor Referral Admission',
        },
        { headers }
      )
      showToast('OPD patient admitted to IPD')
      setRefPatientId('')
      setRefNotes('')
      await fetchDeskData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const handleIpdStatusChange = async (admissionId: number, status: 'DISCHARGED' | 'TRANSFERRED') => {
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.patch(`/api/eme_book/ipd/admissions/${admissionId}/status`, { status }, { headers })
      showToast(`IPD Admission #${admissionId} marked ${status} and bed released`)
      await fetchDeskData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const totalAvailBeds = beds.reduce((sum, b) => sum + Number(b.available_count || 0), 0)
  const totalReservedBeds = beds.reduce((sum, b) => sum + Number(b.reserved_count || 0), 0)
  const activeAdmittedCount = admissions.filter((a) => a.status === 'ADMITTED').length

  return (
    <main className="app-main">
      <Link className="text-link" to="/dashboard" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to dashboard
      </Link>

      <div className="doctor-dashboard-header">
        <div>
          <div className="eyebrow">Hospital IPD & Emergency Command Desk</div>
          <h1>Emergency Arrivals & IPD Admissions</h1>
          <p>Monitor incoming ambulances, manage reserved IPD beds, and admit patients on arrival.</p>
        </div>

        <div className="doctor-header-controls">
          <select
            aria-label="Select hospital desk"
            className="doctor-profile-select"
            value={selectedHospitalId}
            onChange={(e) => setSelectedHospitalId(Number(e.target.value))}
          >
            {hospitals.map((h) => (
              <option key={h.id} value={h.id}>
                {h.hospital_name} ({h.city})
              </option>
            ))}
          </select>

          <span className={`socket-badge ${isConnected ? 'online' : 'offline'}`}>
            <span className="socket-indicator-dot" />
            {isConnected ? 'Live Desk' : 'Offline'}
          </span>

          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => void fetchDeskData()}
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

      {/* Metrics Strip */}
      <div className="metric-strip" style={{ marginBottom: 22 }}>
        <div className="metric-card">
          <div className="metric-icon rose">
            <FiTruck size={20} />
          </div>
          <div className="metric-data">
            <strong>{incomingBookings.filter((b) => b.status !== 'ADMITTED').length}</strong>
            <span>Incoming Emergencies</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon amber">
            <FiActivity size={20} />
          </div>
          <div className="metric-data">
            <strong>{totalReservedBeds}</strong>
            <span>Reserved Beds</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon teal">
            <FiHome size={20} />
          </div>
          <div className="metric-data">
            <strong>{totalAvailBeds}</strong>
            <span>Beds Available Now</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon mint">
            <FiUsers size={20} />
          </div>
          <div className="metric-data">
            <strong>{activeAdmittedCount}</strong>
            <span>Active IPD Inpatients</span>
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="doctor-control-bar" style={{ marginBottom: 22 }}>
        <div className="filter-pill-group">
          <button
            type="button"
            className={`pill-btn ${activeTab === 'incoming' ? 'active' : ''}`}
            onClick={() => setActiveTab('incoming')}
          >
            Incoming Emergencies & Reservations ({incomingBookings.length})
          </button>
          <button
            type="button"
            className={`pill-btn ${activeTab === 'beds' ? 'active' : ''}`}
            onClick={() => setActiveTab('beds')}
          >
            Live Bed Availability ({beds.length} Pools)
          </button>
          <button
            type="button"
            className={`pill-btn ${activeTab === 'admissions' ? 'active' : ''}`}
            onClick={() => setActiveTab('admissions')}
          >
            IPD Admissions Registry ({admissions.length})
          </button>
          <button
            type="button"
            className={`pill-btn ${activeTab === 'blood' ? 'active' : ''}`}
            onClick={() => setActiveTab('blood')}
          >
            <FiDroplet size={13} /> Blood Bank & Requests ({bloodBookings.length})
          </button>
        </div>
      </div>

      {/* TAB 1: INCOMING EMERGENCY BOOKINGS + RESERVED BEDS */}
      {activeTab === 'incoming' && (
        <section className="doctor-call-console">
          <h2 style={{ margin: '0 0 14px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>
            Incoming Emergency Bookings & Pre-Arrival Records
          </h2>
          <div className="table-responsive">
            <table className="user-table">
              <thead>
                <tr>
                  <th>Booking</th>
                  <th>Patient & Emergency</th>
                  <th>Bed Reserved</th>
                  <th>Ambulance & Driver</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {incomingBookings.map((b) => (
                  <tr key={b.id}>
                    <td>#{b.id}</td>
                    <td>
                      <strong>{b.patient_name}</strong>
                      <small style={{ display: 'block', color: 'var(--muted)' }}>
                        {b.emergency_type} · {b.contact_phone}
                      </small>
                      {b.symptoms && (
                        <small style={{ display: 'block', color: '#475569' }}>{b.symptoms}</small>
                      )}
                    </td>
                    <td>
                      <span className="queue-pill queue-waiting">{b.bed_type}</span>
                    </td>
                    <td>
                      {b.vehicle_number ? (
                        <>
                          <strong>{b.vehicle_number}</strong> ({b.ambulance_type?.toUpperCase()})
                          <small style={{ display: 'block', color: 'var(--muted)' }}>
                            {b.driver_name || 'Driver'} {b.driver_phone ? `· ${b.driver_phone}` : ''}
                          </small>
                        </>
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>Walk-in / Pending</span>
                      )}
                    </td>
                    <td>
                      <span className={`queue-pill ${b.status === 'ADMITTED' ? 'queue-in_consultation' : 'queue-calling'}`}>
                        {b.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <Link className="small-action-btn" to={`/emergency/track/${b.id}`}>
                          <FiNavigation size={13} /> Track
                        </Link>
                        {b.status !== 'ARRIVED_HOSPITAL' && b.status !== 'ADMITTED' && (
                          <button
                            type="button"
                            className="small-action-btn amber"
                            disabled={isActionLoading}
                            onClick={() => void handleMarkArrived(b.id)}
                          >
                            Mark Arrived
                          </button>
                        )}
                        {b.status !== 'ADMITTED' && (
                          <button
                            type="button"
                            className="small-action-btn primary"
                            disabled={isActionLoading}
                            onClick={() => void handleAdmitPatient(b.id)}
                          >
                            <FiUserCheck size={13} /> Admit Patient
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {incomingBookings.length === 0 && (
                  <tr>
                    <td colSpan={6} className="empty-table-cell">
                      No incoming emergency bookings for this hospital yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {reservations.length > 0 && (
            <div style={{ marginTop: 22 }}>
              <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>Bed Reservation Audit</h3>
              <div className="recent-booking-pills">
                {reservations.slice(0, 8).map((r) => (
                  <div key={r.id} className="recent-booking-chip">
                    <span>
                      Reservation #{r.id} (Booking #{r.booking_id} — {r.patient_name || 'Patient'}) ·{' '}
                      <strong>{r.bed_type}</strong> · <em>{r.status}</em>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: LIVE BED AVAILABILITY MANAGER */}
      {activeTab === 'beds' && (
        <section className="action-grid">
          {beds.map((bed) => (
            <div key={bed.id} className="clinical-dossier-panel">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div>
                  <span className="summary-label">IPD / Emergency Bed Pool</span>
                  <h2 style={{ margin: '4px 0 0', fontFamily: 'Manrope, sans-serif' }}>{bed.bed_type}</h2>
                </div>
                <span className={`queue-pill ${bed.status === 'AVAILABLE' ? 'queue-in_consultation' : 'queue-on_hold'}`}>
                  {bed.status}
                </span>
              </div>

              <div className="bed-grid-mini" style={{ marginBottom: 16 }}>
                <div className="bed-chip highlight">
                  <span>Available</span>
                  <strong>{bed.available_count}</strong>
                </div>
                <div className="bed-chip">
                  <span>Reserved</span>
                  <strong>{bed.reserved_count}</strong>
                </div>
                <div className="bed-chip">
                  <span>Occupied</span>
                  <strong>{bed.occupied_count}</strong>
                </div>
                <div className="bed-chip">
                  <span>Total</span>
                  <strong>{bed.total_count}</strong>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="small-action-btn primary"
                  disabled={isActionLoading}
                  onClick={() => void handleBedAdjustment(bed, 1)}
                >
                  <FiPlus size={13} /> +1 Available
                </button>
                <button
                  type="button"
                  className="small-action-btn"
                  disabled={isActionLoading || bed.available_count === 0}
                  onClick={() => void handleBedAdjustment(bed, -1)}
                >
                  -1 Available
                </button>
                <button
                  type="button"
                  className="small-action-btn amber"
                  disabled={isActionLoading}
                  onClick={() =>
                    void handleBedAdjustment(
                      bed,
                      0,
                      bed.status === 'MAINTENANCE' ? 'AVAILABLE' : 'MAINTENANCE'
                    )
                  }
                >
                  {bed.status === 'MAINTENANCE' ? 'Set Available' : 'Set Maintenance'}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* TAB 3: IPD ADMISSIONS REGISTRY (EMERGENCY + OPD REFERRALS) */}
      {activeTab === 'admissions' && (
        <div className="doctor-layout-grid">
          <section className="doctor-call-console" style={{ marginBottom: 0 }}>
            <h2 style={{ margin: '0 0 14px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>
              IPD Admissions (Emergency + OPD Referrals)
            </h2>
            <div className="table-responsive">
              <table className="user-table">
                <thead>
                  <tr>
                    <th>IPD ID</th>
                    <th>Patient</th>
                    <th>Source</th>
                    <th>Bed / Hospital</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {admissions.map((adm) => (
                    <tr key={adm.id}>
                      <td>#{adm.id}</td>
                      <td>
                        <strong>{adm.patient_name}</strong>
                        <small style={{ display: 'block', color: 'var(--muted)' }}>
                          Patient #{adm.patient_id} {adm.emergency_type ? `· ${adm.emergency_type}` : ''}
                        </small>
                      </td>
                      <td>
                        <span className={`queue-pill ${adm.admission_source === 'EMERGENCY' ? 'queue-calling' : 'queue-waiting'}`}>
                          {adm.admission_source}
                        </span>
                      </td>
                      <td>
                        <strong>{adm.bed_type}</strong>
                        <small style={{ display: 'block', color: 'var(--muted)' }}>
                          {adm.hospital_name || `Hospital #${adm.hospital_id}`}
                        </small>
                      </td>
                      <td>
                        <span className={`queue-pill ${adm.status === 'ADMITTED' ? 'queue-in_consultation' : 'queue-completed'}`}>
                          {adm.status}
                        </span>
                      </td>
                      <td>
                        {adm.status === 'ADMITTED' ? (
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="small-action-btn"
                              disabled={isActionLoading}
                              onClick={() => void handleIpdStatusChange(adm.id, 'DISCHARGED')}
                            >
                              <FiCheckCircle size={13} /> Discharge
                            </button>
                            <button
                              type="button"
                              className="small-action-btn amber"
                              disabled={isActionLoading}
                              onClick={() => void handleIpdStatusChange(adm.id, 'TRANSFERRED')}
                            >
                              Transfer
                            </button>
                          </div>
                        ) : (
                          <small style={{ color: 'var(--muted)' }}>
                            {adm.discharged_at ? new Date(adm.discharged_at).toLocaleDateString() : 'Closed'}
                          </small>
                        )}
                      </td>
                    </tr>
                  ))}
                  {admissions.length === 0 && (
                    <tr>
                      <td colSpan={6} className="empty-table-cell">
                        No IPD admissions recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Direct OPD Referral to IPD Form */}
          <aside className="clinical-dossier-panel">
            <h2 style={{ margin: '0 0 8px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>
              Admit Existing OPD Patient to IPD
            </h2>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--muted)' }}>
              Transfer or refer a registered OPD patient into an inpatient bed at this hospital.
            </p>
            <form className="form-stack" onSubmit={handleDirectOpdAdmission}>
              <div className="field">
                <label htmlFor="ref-patient">Select Patient *</label>
                <select
                  id="ref-patient"
                  value={refPatientId}
                  onChange={(e) => setRefPatientId(e.target.value)}
                  required
                >
                  <option value="" disabled>
                    Choose registered patient...
                  </option>
                  {opdPatients.map((p) => (
                    <option key={p.id} value={p.id}>
                      #{p.id} — {p.patient_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="ref-bed-type">Bed Type *</label>
                <select
                  id="ref-bed-type"
                  value={refBedType}
                  onChange={(e) => setRefBedType(e.target.value as 'GENERAL' | 'ICU' | 'EMERGENCY' | 'OXYGEN')}
                >
                  <option value="GENERAL">GENERAL</option>
                  <option value="ICU">ICU</option>
                  <option value="EMERGENCY">EMERGENCY</option>
                  <option value="OXYGEN">OXYGEN</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="ref-notes">Admission Notes</label>
                <textarea
                  id="ref-notes"
                  placeholder="Ward transfer reason, diagnosis, or attending orders..."
                  value={refNotes}
                  onChange={(e) => setRefNotes(e.target.value)}
                />
              </div>

              <button type="submit" className="button" disabled={isActionLoading} style={{ width: '100%' }}>
                <FiUserCheck size={15} /> Admit OPD Patient to IPD
              </button>
            </form>
          </aside>
        </div>
      )}

      {/* TAB 4: BLOOD BANK STOCK & REQUESTS */}
      {activeTab === 'blood' && (
        <div className="form-stack">
          <section className="doctor-call-console" style={{ marginBottom: 0 }}>
            <BloodInventoryManager
              mode="hospital"
              hospitalId={selectedHospitalId}
              hospitalName={hospitals.find((h) => h.id === selectedHospitalId)?.hospital_name}
              isBloodBank={Boolean(hospitals.find((h) => h.id === selectedHospitalId)?.is_blood_bank)}
              inventory={hospitals.find((h) => h.id === selectedHospitalId)?.blood_inventory || []}
              onUpdated={fetchDeskData}
            />
          </section>

          <section className="doctor-call-console" style={{ marginBottom: 0 }}>
            <h2 style={{ margin: '0 0 14px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>
              Incoming Blood Requests ({bloodBookings.length})
            </h2>
            <div className="table-responsive">
              <table className="user-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Blood Group</th>
                    <th>Patient &amp; Address</th>
                    <th>Contact Person</th>
                    <th>Prescription</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {bloodBookings.map((b) => (
                    <tr key={b.id}>
                      <td>#{b.id}</td>
                      <td>
                        <span className="blood-group-chip available">
                          <strong>{b.blood_group}</strong>
                        </span>
                      </td>
                      <td>
                        <strong>{b.patient_name}</strong>
                        <small style={{ display: 'block', color: 'var(--muted)' }}>{b.patient_address}</small>
                      </td>
                      <td>
                        <strong>{b.contact_person_name}</strong>
                        <small style={{ display: 'block', color: 'var(--muted)' }}>{b.contact_person_phone}</small>
                      </td>
                      <td>
                        <CopyLinkAction
                          url={b.prescription_photo}
                          fallbackApiPath={`/api/blood-banks/bookings/${b.id}/prescription`}
                        />
                      </td>
                      <td>
                        <span
                          className={`status-pill ${
                            b.status === 'APPROVED' || b.status === 'COMPLETED'
                              ? 'online'
                              : b.status === 'REJECTED'
                              ? 'offline'
                              : 'busy'
                          }`}
                        >
                          {b.status}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {b.status === 'PENDING' && (
                            <button
                              type="button"
                              className="small-action-btn primary"
                              disabled={isActionLoading}
                              onClick={async () => {
                                setIsActionLoading(true)
                                try {
                                  const token = getAuthToken()
                                  await api.patch(
                                    `/api/blood-banks/bookings/${b.id}/status`,
                                    { status: 'APPROVED' },
                                    { headers: token ? { Authorization: `Bearer ${token}` } : {} }
                                  )
                                  showToast(`Blood request #${b.id} approved`)
                                  await fetchDeskData()
                                } catch (err) {
                                  setError(getApiError(err))
                                } finally {
                                  setIsActionLoading(false)
                                }
                              }}
                            >
                              Approve
                            </button>
                          )}
                          {b.status !== 'COMPLETED' && b.status !== 'REJECTED' && (
                            <button
                              type="button"
                              className="small-action-btn"
                              disabled={isActionLoading}
                              onClick={async () => {
                                setIsActionLoading(true)
                                try {
                                  const token = getAuthToken()
                                  await api.patch(
                                    `/api/blood-banks/bookings/${b.id}/status`,
                                    { status: 'COMPLETED' },
                                    { headers: token ? { Authorization: `Bearer ${token}` } : {} }
                                  )
                                  showToast(`Blood request #${b.id} completed`)
                                  await fetchDeskData()
                                } catch (err) {
                                  setError(getApiError(err))
                                } finally {
                                  setIsActionLoading(false)
                                }
                              }}
                            >
                              Complete
                            </button>
                          )}
                          {b.status === 'PENDING' && (
                            <button
                              type="button"
                              className="small-action-btn danger"
                              disabled={isActionLoading}
                              onClick={async () => {
                                setIsActionLoading(true)
                                try {
                                  const token = getAuthToken()
                                  await api.patch(
                                    `/api/blood-banks/bookings/${b.id}/status`,
                                    { status: 'REJECTED' },
                                    { headers: token ? { Authorization: `Bearer ${token}` } : {} }
                                  )
                                  showToast(`Blood request #${b.id} rejected`)
                                  await fetchDeskData()
                                } catch (err) {
                                  setError(getApiError(err))
                                } finally {
                                  setIsActionLoading(false)
                                }
                              }}
                            >
                              Reject
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {bloodBookings.length === 0 && (
                    <tr>
                      <td colSpan={7} className="empty-table-cell">
                        No blood requests submitted for this hospital yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
