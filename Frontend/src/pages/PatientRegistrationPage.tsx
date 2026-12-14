import { useState } from 'react'
import type { FormEvent } from 'react'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiArrowRight,
  FiCheck,
  FiClipboard,
  FiHeart,
  FiInfo,
  FiMapPin,
  FiUser,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { getApiError, api } from '../api/client'
import { getAuthToken } from '../context/authStorage'

type PatientForm = {
  patient_name: string
  date_of_birth: string
  gender: string
  blood_group: string
  allergies: string
  medical_conditions: string
  emergency_contact_name: string
  emergency_contact_phone: string
  address: string
  is_self: boolean
}

const initialForm: PatientForm = {
  patient_name: '',
  date_of_birth: '',
  gender: '',
  blood_group: '',
  allergies: '',
  medical_conditions: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  address: '',
  is_self: false,
}

export function PatientRegistrationPage() {
  const [form, setForm] = useState(initialForm)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  function updateField<Key extends keyof PatientForm>(key: Key, value: PatientForm[Key]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSuccess('')
    const token = getAuthToken()
    if (!token) {
      setError('Your session has expired. Please sign in again.')
      return
    }

    setIsSubmitting(true)
    try {
      const { data } = await api.post<{ message?: string }>('/api/patient_form_fillup', form, {
        headers: { Authorization: `Bearer ${token}` },
      })
      setSuccess(data.message || 'Patient details were saved successfully.')
      setForm(initialForm)
    } catch (submitError) {
      setError(getApiError(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="app-main">
      <Link
        className="text-link"
        to="/dashboard"
        style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}
      >
        <FiArrowLeft size={15} /> Back to overview
      </Link>
      <div className="page-heading">
        <div className="eyebrow">Patient registration</div>
        <h1>Add patient details</h1>
        <p>Provide the essential information and an emergency contact.</p>
      </div>

      <div className="registration-layout">
        <section className="form-panel">
          <div className="form-heading">
            <span className="feature-icon">
              <FiClipboard size={19} />
            </span>
            <span>
              <h2>Patient information</h2>
              <p>Fields marked below are required by the registration service.</p>
            </span>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="form-stack">
              {error && (
                <div className="form-alert" role="alert">
                  <FiAlertCircle size={16} /> {error}
                </div>
              )}
              {success && (
                <div className="form-alert success" role="status">
                  <FiCheck size={16} /> {success}
                </div>
              )}
              <div className="check-row">
                <input
                  id="is-self"
                  type="checkbox"
                  checked={form.is_self}
                  onChange={(event) => updateField('is_self', event.target.checked)}
                />
                <label htmlFor="is-self">I am registering my own patient details</label>
              </div>

              <div className="field-grid">
                <div className="field">
                  <label htmlFor="patient-name">Patient full name *</label>
                  <input
                    id="patient-name"
                    type="text"
                    value={form.patient_name}
                    onChange={(event) => updateField('patient_name', event.target.value)}
                    maxLength={200}
                    autoComplete="name"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="date-of-birth">Date of birth *</label>
                  <input
                    id="date-of-birth"
                    type="date"
                    value={form.date_of_birth}
                    onChange={(event) => updateField('date_of_birth', event.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="gender">Gender *</label>
                  <select
                    id="gender"
                    value={form.gender}
                    onChange={(event) => updateField('gender', event.target.value)}
                    required
                  >
                    <option value="" disabled>
                      Select gender
                    </option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="others">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="blood-group">Blood group</label>
                  <select
                    id="blood-group"
                    value={form.blood_group}
                    onChange={(event) => updateField('blood_group', event.target.value)}
                  >
                    <option value="">Not specified</option>
                    {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => (
                      <option key={group} value={group}>
                        {group}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-section-title">
                <FiHeart size={16} /> Health details
              </div>
              <div className="field">
                <label htmlFor="allergies">Allergies</label>
                <textarea
                  id="allergies"
                  placeholder="List known allergies, or leave blank if none are known"
                  value={form.allergies}
                  onChange={(event) => updateField('allergies', event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="medical-conditions">Medical conditions</label>
                <textarea
                  id="medical-conditions"
                  placeholder="Include relevant conditions or medications"
                  value={form.medical_conditions}
                  onChange={(event) => updateField('medical_conditions', event.target.value)}
                />
              </div>

              <div className="form-section-title">
                <FiUser size={16} /> Emergency contact
              </div>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="contact-name">Contact full name *</label>
                  <input
                    id="contact-name"
                    type="text"
                    value={form.emergency_contact_name}
                    onChange={(event) => updateField('emergency_contact_name', event.target.value)}
                    maxLength={100}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="contact-phone">Contact phone *</label>
                  <input
                    id="contact-phone"
                    type="tel"
                    value={form.emergency_contact_phone}
                    onChange={(event) =>
                      updateField('emergency_contact_phone', event.target.value)
                    }
                    maxLength={15}
                    required
                  />
                </div>
              </div>

              <div className="form-section-title">
                <FiMapPin size={16} /> Address
              </div>
              <div className="field">
                <label htmlFor="address">Patient address *</label>
                <textarea
                  id="address"
                  placeholder="Street address, city, and postal code"
                  value={form.address}
                  onChange={(event) => updateField('address', event.target.value)}
                  required
                />
              </div>
            </div>

            <div className="form-actions">
              <Link className="button button-secondary" to="/dashboard">
                Cancel
              </Link>
              <button className="button" type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Saving details...' : 'Save patient details'}
                {!isSubmitting && <FiArrowRight size={15} />}
              </button>
            </div>
          </form>
        </section>

        <aside className="side-panel">
          <span className="feature-icon">
            <FiInfo size={18} />
          </span>
          <h3>A note about your details</h3>
          <p>
            Only enter information you are comfortable providing. The registration currently saves
            the fields on this form to your existing patient endpoint.
          </p>
          <ul>
            <li>
              <FiCheck size={14} /> Patient identity
            </li>
            <li>
              <FiCheck size={14} /> Health details
            </li>
            <li>
              <FiCheck size={14} /> Emergency contact
            </li>
          </ul>
        </aside>
      </div>
    </main>
  )
}
