import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiDroplet,
  FiFileText,
  FiHome,
  FiMapPin,
  FiPhone,
  FiRefreshCw,
  FiSearch,
  FiUpload,
  FiUser,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { CopyLinkAction } from '../components/CopyLinkAction'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const

type BloodInventoryRow = {
  id?: number
  hospital_id: number
  blood_group: string
  status: 'AVAILABLE' | 'OUT_OF_STOCK'
  units_available: number
}

type BloodCentre = {
  id: number
  hospital_name: string
  address: string
  city: string
  phone_no: string
  has_emergency_unit: boolean
  blood_inventory: BloodInventoryRow[]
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
  created_at: string
}

export function BloodBankPage() {
  const { user } = useAuth()
  const [centres, setCentres] = useState<BloodCentre[]>([])
  const [myBookings, setMyBookings] = useState<BloodBookingRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('')
  const [bloodGroupFilter, setBloodGroupFilter] = useState<string>('ALL')

  // Booking form fields
  const [selectedHospitalId, setSelectedHospitalId] = useState<string>('')
  const [bloodGroup, setBloodGroup] = useState<string>('O+')
  const [patientName, setPatientName] = useState('')
  const [contactPersonName, setContactPersonName] = useState(user?.name || '')
  const [contactPersonPhone, setContactPersonPhone] = useState('')
  const [patientAddress, setPatientAddress] = useState('')
  const [prescriptionPhoto, setPrescriptionPhoto] = useState('')
  const [prescriptionFileName, setPrescriptionFileName] = useState('')
  const [prescriptionInputMode, setPrescriptionInputMode] = useState<'upload' | 'url'>('upload')

  const loadData = useCallback(async () => {
    setIsLoading(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const [centresRes, bookingsRes] = await Promise.allSettled([
        api.get<{ centres: BloodCentre[] }>('/api/blood-banks/centres'),
        api.get<{ bookings: BloodBookingRecord[] }>('/api/blood-banks/bookings', { headers }),
      ])

      if (centresRes.status === 'fulfilled') {
        const list = centresRes.value.data.centres || []
        setCentres(list)
        setSelectedHospitalId((prev) => prev || (list[0] ? String(list[0].id) : ''))
      }
      if (bookingsRes.status === 'fulfilled') {
        setMyBookings(bookingsRes.value.data.bookings || [])
      }
      setError('')
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const filteredCentres = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return centres.filter((c) => {
      if (bloodGroupFilter !== 'ALL') {
        const hasAvail = c.blood_inventory.some(
          (b) => b.blood_group === bloodGroupFilter && b.status === 'AVAILABLE'
        )
        if (!hasAvail) return false
      }
      if (!q) return true
      return (
        c.hospital_name.toLowerCase().includes(q) ||
        (c.city && c.city.toLowerCase().includes(q)) ||
        (c.address && c.address.toLowerCase().includes(q)) ||
        (c.phone_no && c.phone_no.toLowerCase().includes(q))
      )
    })
  }, [centres, searchQuery, bloodGroupFilter])

  const handleSelectCentre = (centre: BloodCentre, preferredGroup?: string) => {
    setSelectedHospitalId(String(centre.id))
    if (preferredGroup) {
      setBloodGroup(preferredGroup)
    } else {
      const firstAvail = centre.blood_inventory.find((b) => b.status === 'AVAILABLE')
      if (firstAvail) setBloodGroup(firstAvail.blood_group)
    }
    setSuccess('')
    setError('')
  }

  const handlePrescriptionFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      setError('Prescription file must be under 5 MB.')
      return
    }
    setError('')
    setPrescriptionFileName(file.name)
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPrescriptionPhoto(reader.result)
      }
    }
    reader.readAsDataURL(file)
  }

  const handleSubmitBooking = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')

    if (!selectedHospitalId) {
      setError('Please select a blood donation centre.')
      return
    }
    if (!prescriptionPhoto.trim()) {
      setError("Please upload a doctor's prescription photo or provide a prescription image URL.")
      return
    }

    setIsSubmitting(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.post<{ message?: string }>(
        '/api/blood-banks/bookings',
        {
          hospital_id: Number(selectedHospitalId),
          blood_group: bloodGroup,
          patient_name: patientName,
          contact_person_name: contactPersonName,
          contact_person_phone: contactPersonPhone,
          patient_address: patientAddress,
          prescription_photo: prescriptionPhoto.trim(),
        },
        { headers }
      )

      setSuccess(data.message || 'Blood request booking submitted successfully.')
      setPatientName('')
      setContactPersonPhone('')
      setPatientAddress('')
      setPrescriptionPhoto('')
      setPrescriptionFileName('')
      await loadData()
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
          <div className="eyebrow">Blood Bank & Donation Network</div>
          <h1>Blood Donation Centres & Booking</h1>
          <p>
            Browse verified hospital blood centres, check live available blood groups and contact numbers, and submit a blood request with a doctor&apos;s prescription.
          </p>
        </div>

        <button
          type="button"
          className="button button-small button-secondary"
          onClick={() => void loadData()}
          disabled={isLoading}
        >
          <FiRefreshCw size={15} className={isLoading ? 'spin' : ''} /> Refresh Centres
        </button>
      </div>

      {error && (
        <div className="form-alert" role="alert" style={{ marginBottom: 18 }}>
          <FiAlertCircle size={16} /> {error}
        </div>
      )}

      {success && (
        <div className="form-alert success" role="status" style={{ marginBottom: 18 }}>
          <FiCheck size={17} /> {success}
        </div>
      )}

      <div className="registration-layout">
        {/* LEFT: BLOOD DONATION CENTRES LIST */}
        <section className="form-panel">
          <div className="form-heading" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              <span className="feature-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>
                <FiDroplet size={20} />
              </span>
              <div>
                <h2>Blood Donation Centres ({filteredCentres.length})</h2>
                <p>Click a centre or available blood group badge to pre-fill the booking form.</p>
              </div>
            </div>
          </div>

          <div className="user-management-controls" style={{ marginTop: 14, marginBottom: 18 }}>
            <div className="search-field-wrap">
              <FiSearch size={16} />
              <input
                type="text"
                placeholder="Search centre name, city, address, or phone..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <select
              aria-label="Filter by available blood group"
              className="doctor-profile-select"
              value={bloodGroupFilter}
              onChange={(e) => setBloodGroupFilter(e.target.value)}
            >
              <option value="ALL">All Blood Groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  Available: {bg}
                </option>
              ))}
            </select>
          </div>

          <div className="blood-centres-list">
            {filteredCentres.map((centre) => {
              const isSelected = String(centre.id) === selectedHospitalId
              const availableGroups = centre.blood_inventory.filter((b) => b.status === 'AVAILABLE')
              const outOfStockGroups = centre.blood_inventory.filter((b) => b.status === 'OUT_OF_STOCK')

              return (
                <div
                  key={centre.id}
                  className={`blood-centre-card ${isSelected ? 'selected' : ''}`}
                >
                  <div className="blood-centre-top">
                    <div>
                      <h3>
                        <FiHome size={15} style={{ color: 'var(--teal)', marginRight: 6 }} />
                        {centre.hospital_name}
                      </h3>
                      <p className="blood-centre-meta">
                        <FiMapPin size={13} /> {centre.address}, {centre.city}
                      </p>
                      <p className="blood-centre-meta">
                        <FiPhone size={13} /> Contact:{' '}
                        <a href={`tel:${centre.phone_no}`} className="phone-link">
                          {centre.phone_no}
                        </a>
                      </p>
                    </div>

                    <button
                      type="button"
                      className={`button button-small ${isSelected ? '' : 'button-secondary'}`}
                      onClick={() => handleSelectCentre(centre)}
                    >
                      {isSelected ? 'Selected' : 'Select Centre'}
                    </button>
                  </div>

                  <div className="blood-badges-wrap">
                    {availableGroups.map((b) => (
                      <button
                        key={b.blood_group}
                        type="button"
                        className="blood-group-chip available"
                        onClick={() => handleSelectCentre(centre, b.blood_group)}
                        title={`Select ${b.blood_group} at ${centre.hospital_name}`}
                      >
                        <strong>{b.blood_group}</strong>
                        <span>
                          Available{b.units_available > 0 ? ` (${b.units_available}u)` : ''}
                        </span>
                      </button>
                    ))}
                    {outOfStockGroups.map((b) => (
                      <span key={b.blood_group} className="blood-group-chip out-of-stock">
                        <strong>{b.blood_group}</strong>
                        <span>Out of Stock</span>
                      </span>
                    ))}
                    {centre.blood_inventory.length === 0 && (
                      <span className="blood-empty-note">
                        Blood group inventory not updated yet — call {centre.phone_no} or submit a request.
                      </span>
                    )}
                  </div>
                </div>
              )
            })}

            {!isLoading && filteredCentres.length === 0 && (
              <p className="no-records-note">No matching blood donation centres found.</p>
            )}
          </div>
        </section>

        {/* RIGHT: BLOOD BOOKING FORM */}
        <aside className="form-panel">
          <div className="form-heading">
            <span className="feature-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>
              <FiFileText size={19} />
            </span>
            <span>
              <h2>Book Blood Requirement</h2>
              <p>Provide patient, contact person, and doctor&apos;s prescription photo.</p>
            </span>
          </div>

          <form className="form-stack" onSubmit={handleSubmitBooking}>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="blood-centre-select">Blood Donation Centre *</label>
                <select
                  id="blood-centre-select"
                  required
                  value={selectedHospitalId}
                  onChange={(e) => setSelectedHospitalId(e.target.value)}
                >
                  <option value="" disabled>
                    Select a centre
                  </option>
                  {centres.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.hospital_name} ({c.city}) — {c.phone_no}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="blood-group-select">Required Blood Group *</label>
                <select
                  id="blood-group-select"
                  required
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value)}
                >
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="blood-patient-name">Patient Name *</label>
              <input
                id="blood-patient-name"
                type="text"
                required
                maxLength={200}
                placeholder="Full name of the patient receiving blood"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
              />
            </div>

            <div className="field-grid">
              <div className="field">
                <label htmlFor="blood-contact-name">Contact Person Name *</label>
                <input
                  id="blood-contact-name"
                  type="text"
                  required
                  maxLength={150}
                  placeholder="Attendant / family contact name"
                  value={contactPersonName}
                  onChange={(e) => setContactPersonName(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="blood-contact-phone">Contact Person Phone No *</label>
                <input
                  id="blood-contact-phone"
                  type="tel"
                  required
                  maxLength={30}
                  placeholder="+91 9876543210"
                  value={contactPersonPhone}
                  onChange={(e) => setContactPersonPhone(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="blood-patient-address">Patient Address *</label>
              <textarea
                id="blood-patient-address"
                required
                maxLength={1000}
                placeholder="Full residential or ward/hospital address"
                value={patientAddress}
                onChange={(e) => setPatientAddress(e.target.value)}
              />
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label htmlFor="blood-prescription-input" style={{ margin: 0 }}>
                  Doctor&apos;s Prescription Photo *
                </label>
                <span style={{ display: 'inline-flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`button-sync-small ${prescriptionInputMode === 'upload' ? 'active-mode' : ''}`}
                    onClick={() => setPrescriptionInputMode('upload')}
                  >
                    <FiUpload size={12} /> Upload File
                  </button>
                  <button
                    type="button"
                    className={`button-sync-small ${prescriptionInputMode === 'url' ? 'active-mode' : ''}`}
                    onClick={() => setPrescriptionInputMode('url')}
                  >
                    Paste URL
                  </button>
                </span>
              </div>

              {prescriptionInputMode === 'upload' ? (
                <div className="prescription-upload-box">
                  <input
                    id="blood-prescription-input"
                    type="file"
                    accept="image/*,.pdf"
                    onChange={handlePrescriptionFileChange}
                  />
                  {prescriptionFileName && (
                    <small style={{ color: 'var(--teal-dark)', fontWeight: 700 }}>
                      Selected: {prescriptionFileName}
                    </small>
                  )}
                </div>
              ) : (
                <input
                  id="blood-prescription-input"
                  type="url"
                  placeholder="https://example.com/prescription.jpg"
                  value={prescriptionPhoto.startsWith('data:') ? '' : prescriptionPhoto}
                  onChange={(e) => {
                    setPrescriptionFileName('')
                    setPrescriptionPhoto(e.target.value)
                  }}
                />
              )}

              {prescriptionPhoto && prescriptionPhoto.startsWith('data:image/') && (
                <div className="prescription-preview-wrap">
                  <img src={prescriptionPhoto} alt="Prescription preview" className="prescription-thumb" />
                </div>
              )}
            </div>

            <div className="form-actions">
              <button className="button" type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Submitting Request...' : 'Submit Blood Request'}
              </button>
            </div>
          </form>
        </aside>
      </div>

      {/* USER'S SUBMITTED BLOOD BOOKINGS */}
      <section className="form-panel" style={{ marginTop: 26 }}>
        <div className="form-heading">
          <span className="feature-icon">
            <FiUser size={19} />
          </span>
          <span>
            <h2>My Blood Requests ({myBookings.length})</h2>
            <p>Track blood donation requests you have submitted and review prescription links.</p>
          </span>
        </div>

        <div className="table-responsive">
          <table className="user-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Donation Centre & Phone</th>
                <th>Blood Group</th>
                <th>Patient & Address</th>
                <th>Contact Person</th>
                <th>Prescription</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {myBookings.map((b) => (
                <tr key={b.id}>
                  <td>#{b.id}</td>
                  <td>
                    <strong>{b.hospital_name || `Centre #${b.hospital_id}`}</strong>
                    <small style={{ display: 'block', color: 'var(--muted)' }}>
                      {b.hospital_phone}
                    </small>
                  </td>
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
                </tr>
              ))}
              {myBookings.length === 0 && (
                <tr>
                  <td colSpan={7} className="empty-table-cell">
                    No blood request bookings submitted yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
