import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiCheckCircle,
  FiClock,
  FiFileText,
  FiPlus,
  FiShield,
  FiTruck,
  FiXCircle,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { CopyLinkAction } from '../components/CopyLinkAction'
import { getAuthToken } from '../context/authStorage'

type DriverProfile = {
  id: number
  user_id: number
  license_number: string
  license_expiry: string
  vehicle_type: 'BASIC' | 'ADVANCED' | 'ICU'
  vehicle_reg_number: string
  ambulance_id?: number | null
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED'
  rejection_note?: string | null
  photo_url?: string | null
  cancel_count?: number
}

type DriverDoc = {
  id: number
  doc_type: 'LICENSE' | 'RC' | 'INSURANCE' | 'ID_PROOF'
  file_url: string
  uploaded_at: string
}

export function DriverOnboardingPage() {
  const [profile, setProfile] = useState<DriverProfile | null>(null)
  const [documents, setDocuments] = useState<DriverDoc[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Onboarding form
  const [licenseNumber, setLicenseNumber] = useState('')
  const [licenseExpiry, setLicenseExpiry] = useState('')
  const [vehicleType, setVehicleType] = useState<'BASIC' | 'ADVANCED' | 'ICU'>('ADVANCED')
  const [vehicleRegNumber, setVehicleRegNumber] = useState('')
  const [photoUrl, setPhotoUrl] = useState('')

  // Document attachment
  const [docType, setDocType] = useState<'LICENSE' | 'RC' | 'INSURANCE' | 'ID_PROOF'>('LICENSE')
  const [docUrl, setDocUrl] = useState('')

  const loadMyProfile = useCallback(async () => {
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.get<{ profile: DriverProfile | null; documents: DriverDoc[] }>(
        '/api/drv_dispatch/me',
        { headers }
      )
      setError('')
      setProfile(data.profile)
      setDocuments(data.documents || [])
      if (data.profile) {
        setLicenseNumber(data.profile.license_number)
        setLicenseExpiry(
          data.profile.license_expiry ? new Date(data.profile.license_expiry).toISOString().split('T')[0] : ''
        )
        setVehicleType(data.profile.vehicle_type)
        setVehicleRegNumber(data.profile.vehicle_reg_number)
        setPhotoUrl(data.profile.photo_url || '')
      }
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadMyProfile()
    }, 0)
    return () => window.clearTimeout(id)
  }, [loadMyProfile])

  const handleProfileSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    setIsSubmitting(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const payload = {
        license_number: licenseNumber,
        license_expiry: licenseExpiry,
        vehicle_type: vehicleType,
        vehicle_reg_number: vehicleRegNumber,
        photo_url: photoUrl || null,
      }

      if (profile) {
        const { data } = await api.patch<{ message: string }>('/api/drv_dispatch/me', payload, { headers })
        setSuccess(data.message || 'Driver profile updated and re-submitted for verification.')
      } else {
        const { data } = await api.post<{ message: string }>('/api/drv_dispatch/register', payload, { headers })
        setSuccess(data.message || 'Driver registration submitted!')
      }
      await loadMyProfile()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleAttachDocument = async (e: FormEvent) => {
    e.preventDefault()
    if (!docUrl.trim()) return
    setError('')
    setSuccess('')
    setIsSubmitting(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.post(
        '/api/drv_dispatch/documents',
        { doc_type: docType, file_url: docUrl.trim() },
        { headers }
      )
      setDocUrl('')
      setSuccess(`${docType} document attached successfully.`)
      await loadMyProfile()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="app-main">
      <Link className="text-link" to="/ambulance-tasks" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to Driver Console
      </Link>

      <div className="page-heading">
        <div className="eyebrow">Ambulance Fleet Onboarding</div>
        <h1>Driver Registration & Verification</h1>
        <p>Submit your driving license, ambulance registration, and compliance documents to receive emergency dispatches.</p>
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

      {profile && (
        <section className="doctor-call-console" style={{ marginBottom: 22 }}>
          <div className="console-top-row" style={{ borderBottom: 'none', paddingBottom: 0 }}>
            <div className="console-status-group">
              {profile.verification_status === 'VERIFIED' && (
                <span className="queue-state-badge state-active">
                  <FiCheckCircle size={14} /> VERIFIED & READY TO DRIVE
                </span>
              )}
              {profile.verification_status === 'PENDING' && (
                <span className="queue-state-badge state-on_hold">
                  <FiClock size={14} /> VERIFICATION PENDING ADMIN REVIEW
                </span>
              )}
              {profile.verification_status === 'REJECTED' && (
                <span className="queue-state-badge state-stopped">
                  <FiXCircle size={14} /> REJECTED {profile.rejection_note ? `— ${profile.rejection_note}` : ''}
                </span>
              )}
              <span className="location-tag">
                Vehicle: <strong>{profile.vehicle_reg_number}</strong> ({profile.vehicle_type})
              </span>
            </div>

            {profile.verification_status === 'VERIFIED' && (
              <Link className="button button-small" to="/ambulance-tasks">
                <FiTruck size={15} /> Go Online on Driver Home
              </Link>
            )}
          </div>
        </section>
      )}

      <div className="doctor-layout-grid">
        <section className="clinical-dossier-panel">
          <h2 style={{ margin: '0 0 12px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>
            <FiShield size={17} style={{ marginRight: 6, color: 'var(--teal)' }} />
            Driver & Vehicle Details
          </h2>
          <form className="form-stack" onSubmit={handleProfileSubmit}>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="drv-license">Driving License Number *</label>
                <input
                  id="drv-license"
                  type="text"
                  placeholder="WB40-2026-000192"
                  value={licenseNumber}
                  onChange={(e) => setLicenseNumber(e.target.value)}
                  disabled={profile?.verification_status === 'VERIFIED'}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="drv-expiry">License Expiry Date *</label>
                <input
                  id="drv-expiry"
                  type="date"
                  value={licenseExpiry}
                  onChange={(e) => setLicenseExpiry(e.target.value)}
                  disabled={profile?.verification_status === 'VERIFIED'}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="drv-vtype">Ambulance Type *</label>
                <select
                  id="drv-vtype"
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value as 'BASIC' | 'ADVANCED' | 'ICU')}
                  disabled={profile?.verification_status === 'VERIFIED'}
                >
                  <option value="BASIC">BASIC (BLS)</option>
                  <option value="ADVANCED">ADVANCED (ALS)</option>
                  <option value="ICU">ICU (Mobile ICU)</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="drv-vreg">Vehicle Registration No. *</label>
                <input
                  id="drv-vreg"
                  type="text"
                  placeholder="WB40AB9988"
                  value={vehicleRegNumber}
                  onChange={(e) => setVehicleRegNumber(e.target.value)}
                  disabled={profile?.verification_status === 'VERIFIED'}
                  required
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="drv-photo">Driver Photo URL (optional)</label>
              <input
                id="drv-photo"
                type="text"
                placeholder="https://example.com/driver-avatar.jpg"
                value={photoUrl}
                onChange={(e) => setPhotoUrl(e.target.value)}
                disabled={profile?.verification_status === 'VERIFIED'}
              />
            </div>

            {profile?.verification_status !== 'VERIFIED' && (
              <button type="submit" className="button" disabled={isSubmitting || isLoading}>
                {isSubmitting ? 'Submitting...' : profile ? 'Update & Re-submit Profile' : 'Register as Ambulance Driver'}
              </button>
            )}
          </form>
        </section>

        <section className="clinical-dossier-panel">
          <h2 style={{ margin: '0 0 12px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>
            <FiFileText size={17} style={{ marginRight: 6, color: 'var(--teal)' }} />
            Compliance Documents
          </h2>
          <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--muted)' }}>
            Attach License, RC Book, Vehicle Insurance, or Government ID Proof URLs for admin verification.
          </p>

          {profile ? (
            <form className="form-stack" onSubmit={handleAttachDocument} style={{ marginBottom: 18 }}>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="doc-type">Document Type</label>
                  <select
                    id="doc-type"
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as 'LICENSE' | 'RC' | 'INSURANCE' | 'ID_PROOF')}
                  >
                    <option value="LICENSE">Driving License (LICENSE)</option>
                    <option value="RC">Vehicle RC (RC)</option>
                    <option value="INSURANCE">Insurance Certificate (INSURANCE)</option>
                    <option value="ID_PROOF">Government ID Proof (ID_PROOF)</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="doc-url">Document File URL / Reference *</label>
                  <input
                    id="doc-url"
                    type="text"
                    placeholder="https://docs.carebridge.local/license.pdf"
                    value={docUrl}
                    onChange={(e) => setDocUrl(e.target.value)}
                    required
                  />
                </div>
              </div>
              <button type="submit" className="button button-small" disabled={isSubmitting}>
                <FiPlus size={14} /> Attach Document
              </button>
            </form>
          ) : (
            <div className="empty-state-box" style={{ marginBottom: 14 }}>
              <p>Submit your driver profile on the left first, then attach verification documents.</p>
            </div>
          )}

          <div className="dossier-sections">
            {profile?.photo_url && (
              <div className="dossier-item">
                <div className="item-title">DRIVER PHOTO</div>
                <p style={{ wordBreak: 'break-all', fontSize: 12.5 }}>
                  {profile.photo_url}
                </p>
                <div style={{ marginTop: 6 }}>
                  <CopyLinkAction url={profile.photo_url} label="Copy Photo URL" />
                </div>
              </div>
            )}
            {documents.map((doc) => (
              <div key={doc.id} className="dossier-item">
                <div className="item-title">{doc.doc_type}</div>
                <p style={{ wordBreak: 'break-all', fontSize: 12.5 }}>
                  {doc.file_url} · <small>{new Date(doc.uploaded_at).toLocaleString()}</small>
                </p>
                <div style={{ marginTop: 6 }}>
                  <CopyLinkAction url={doc.file_url} label="Copy Link" />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  )
}
