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
  FiX,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import {
  ALL_BLOOD_GROUPS,
  BLOOD_STATUS_META,
  normalizeBloodStatus,
  type BloodInventoryItem,
} from '../components/BloodInventoryManager'
import { CopyLinkAction } from '../components/CopyLinkAction'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'

type BloodCentre = {
  id: number
  hospital_name: string
  address: string
  city: string
  phone_no: string
  has_emergency_unit: boolean
  is_blood_bank: boolean
  blood_inventory: BloodInventoryItem[]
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

  // Selected hospital centre (form is only shown when a centre is selected)
  const [selectedCentre, setSelectedCentre] = useState<BloodCentre | null>(null)
  const [bloodGroup, setBloodGroup] = useState<string>('')
  const [confirmBloodGroup, setConfirmBloodGroup] = useState<string>('')
  const [isBloodGroupConfirmed, setIsBloodGroupConfirmed] = useState(false)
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
        setSelectedCentre((prev) => (prev ? list.find((c) => c.id === prev.id) || null : null))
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
        const hasStock = c.blood_inventory.some(
          (b) => b.blood_group === bloodGroupFilter && normalizeBloodStatus(b.status) !== 'EMPTY'
        )
        if (!hasStock) return false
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
    const nonEmptyGroups = centre.blood_inventory.filter(
      (b) => normalizeBloodStatus(b.status) !== 'EMPTY'
    )
    const defaultGroup = preferredGroup || nonEmptyGroups[0]?.blood_group || ''
    setSelectedCentre(centre)
    setBloodGroup(defaultGroup)
    setConfirmBloodGroup('')
    setIsBloodGroupConfirmed(false)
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

    if (!selectedCentre) {
      setError('Please select a blood donation hospital first.')
      return
    }
    if (!bloodGroup) {
      setError('Please select an available blood group at this hospital.')
      return
    }
    if (confirmBloodGroup !== bloodGroup || !isBloodGroupConfirmed) {
      setError('Please re-select and confirm the required blood group before submitting.')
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
          hospital_id: selectedCentre.id,
          blood_group: bloodGroup,
          confirm_blood_group: confirmBloodGroup,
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
      setConfirmBloodGroup('')
      setIsBloodGroupConfirmed(false)
      await loadData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  const selectableGroupsForCentre = selectedCentre
    ? selectedCentre.blood_inventory.filter((b) => normalizeBloodStatus(b.status) !== 'EMPTY')
    : []

  const selectedGroupEntry = selectedCentre?.blood_inventory.find((b) => b.blood_group === bloodGroup)

  return (
    <main className="app-main">
      <Link className="text-link" to="/dashboard" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to dashboard
      </Link>

      <div className="doctor-dashboard-header">
        <div>
          <div className="eyebrow">Blood Bank &amp; Donation Network</div>
          <h1>Blood Donation Centres &amp; Booking</h1>
          <p>
            Select a blood donating hospital below to view blood groups, stock status, price per litre (₹ / L), contact numbers, and open the booking form.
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
                <p>Click a hospital or blood group badge to fill the blood donation request form.</p>
              </div>
            </div>
          </div>

          <div className="user-management-controls" style={{ marginTop: 14, marginBottom: 18 }}>
            <div className="search-field-wrap">
              <FiSearch size={16} />
              <input
                type="text"
                placeholder="Search hospital name, city, address, or phone..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <select
              aria-label="Filter by blood group"
              className="doctor-profile-select"
              value={bloodGroupFilter}
              onChange={(e) => setBloodGroupFilter(e.target.value)}
            >
              <option value="ALL">All Blood Groups</option>
              {ALL_BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  In Stock: {bg}
                </option>
              ))}
            </select>
          </div>

          <div className="blood-centres-list">
            {filteredCentres.map((centre) => {
              const isSelected = selectedCentre?.id === centre.id
              const hasNonEmpty = centre.blood_inventory.some(
                (b) => normalizeBloodStatus(b.status) !== 'EMPTY'
              )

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
                      disabled={!hasNonEmpty}
                      onClick={() => handleSelectCentre(centre)}
                    >
                      {isSelected ? 'Selected' : hasNonEmpty ? 'Select Hospital' : 'All Empty'}
                    </button>
                  </div>

                  <div className="blood-badges-wrap">
                    {centre.blood_inventory.map((b) => {
                      const st = normalizeBloodStatus(b.status)
                      const meta = BLOOD_STATUS_META[st]
                      const isEmpty = st === 'EMPTY'
                      const priceLabel = `₹${Number(b.price_per_litre || 0).toLocaleString('en-IN')}/L`

                      return isEmpty ? (
                        <span key={b.blood_group} className={`blood-group-chip ${meta.chipClass}`}>
                          <strong>{b.blood_group}</strong>
                          <span>{meta.label}</span>
                          <span>· {priceLabel}</span>
                        </span>
                      ) : (
                        <button
                          key={b.blood_group}
                          type="button"
                          className={`blood-group-chip ${meta.chipClass}`}
                          onClick={() => handleSelectCentre(centre, b.blood_group)}
                          title={`Book ${b.blood_group} (${meta.label}) at ${centre.hospital_name} — ${priceLabel}`}
                        >
                          <strong>{b.blood_group}</strong>
                          <span>{meta.label}</span>
                          <span>· {priceLabel}</span>
                        </button>
                      )
                    })}
                    {centre.blood_inventory.length === 0 && (
                      <span className="blood-empty-note">
                        No blood groups configured for this centre yet.
                      </span>
                    )}
                  </div>
                </div>
              )
            })}

            {!isLoading && filteredCentres.length === 0 && (
              <p className="no-records-note">
                No blood donation centres are available right now. Ask an Admin to mark blood-donating hospitals and add blood groups.
              </p>
            )}
          </div>
        </section>

        {/* RIGHT: CONDITIONAL BLOOD BOOKING FORM (SHOWN ONLY WHEN HOSPITAL IS SELECTED) */}
        <aside className="form-panel">
          {!selectedCentre ? (
            <div className="empty-state-box" style={{ minHeight: 280 }}>
              <FiDroplet size={32} style={{ color: '#dc2626' }} />
              <h3 style={{ margin: '10px 0 6px' }}>Select a Blood Donation Hospital</h3>
              <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13.5 }}>
                Choose a blood donating hospital (or click an available blood group badge) from the list on the left to open the blood donation booking form.
              </p>
            </div>
          ) : (
            <>
              <div className="form-heading" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <span className="feature-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>
                    <FiFileText size={19} />
                  </span>
                  <span>
                    <h2>Book Blood from {selectedCentre.hospital_name}</h2>
                    <p>
                      {selectedCentre.city} · Contact:{' '}
                      <a href={`tel:${selectedCentre.phone_no}`} className="phone-link">
                        {selectedCentre.phone_no}
                      </a>
                    </p>
                  </span>
                </div>
                <button
                  type="button"
                  className="button-sync-small"
                  onClick={() => setSelectedCentre(null)}
                  title="Close booking form"
                >
                  <FiX size={13} /> Change
                </button>
              </div>

              {selectableGroupsForCentre.length === 0 ? (
                <div className="form-alert" role="alert" style={{ marginTop: 14 }}>
                  <FiAlertCircle size={16} /> All blood groups at {selectedCentre.hospital_name} are currently Empty. Please select another hospital.
                </div>
              ) : (
                <form className="form-stack" onSubmit={handleSubmitBooking}>
                  <div className="field-grid">
                    <div className="field">
                      <label htmlFor="blood-group-select">Required Blood Group *</label>
                      <select
                        id="blood-group-select"
                        required
                        value={bloodGroup}
                        onChange={(e) => {
                          setBloodGroup(e.target.value)
                          setIsBloodGroupConfirmed(false)
                        }}
                      >
                        <option value="" disabled>
                          Select blood group
                        </option>
                        {selectableGroupsForCentre.map((b) => {
                          const meta = BLOOD_STATUS_META[normalizeBloodStatus(b.status)]
                          return (
                            <option key={b.blood_group} value={b.blood_group}>
                              {b.blood_group} — {meta.label} (₹{Number(b.price_per_litre || 0).toLocaleString('en-IN')}/L)
                            </option>
                          )
                        })}
                      </select>
                    </div>

                    <div className="field">
                      <label htmlFor="blood-group-confirm-select">Confirm Blood Group *</label>
                      <select
                        id="blood-group-confirm-select"
                        required
                        value={confirmBloodGroup}
                        onChange={(e) => setConfirmBloodGroup(e.target.value)}
                      >
                        <option value="" disabled>
                          Re-select to confirm
                        </option>
                        {selectableGroupsForCentre.map((b) => (
                          <option key={b.blood_group} value={b.blood_group}>
                            {b.blood_group}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {selectedGroupEntry && (
                    <div className="blood-price-banner">
                      <span>
                        Selected: <strong>{selectedGroupEntry.blood_group}</strong> (
                        {BLOOD_STATUS_META[normalizeBloodStatus(selectedGroupEntry.status)].label})
                      </span>
                      <strong>
                        ₹{Number(selectedGroupEntry.price_per_litre || 0).toLocaleString('en-IN')} / Litre
                      </strong>
                    </div>
                  )}

                  {confirmBloodGroup && bloodGroup && confirmBloodGroup !== bloodGroup && (
                    <div className="form-alert" role="alert">
                      <FiAlertCircle size={15} /> Blood group confirmation does not match {bloodGroup}.
                    </div>
                  )}

                  <div className="check-row">
                    <input
                      id="blood-group-confirm-check"
                      type="checkbox"
                      checked={isBloodGroupConfirmed}
                      onChange={(e) => setIsBloodGroupConfirmed(e.target.checked)}
                      required
                    />
                    <label htmlFor="blood-group-confirm-check">
                      I confirm the patient requires blood group <strong>{bloodGroup || 'selected'}</strong> as per the doctor&apos;s prescription *
                    </label>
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
                      {isSubmitting ? 'Submitting Request...' : 'Confirm & Submit Blood Request'}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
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
                <th>Donation Centre &amp; Phone</th>
                <th>Blood Group</th>
                <th>Patient &amp; Address</th>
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
