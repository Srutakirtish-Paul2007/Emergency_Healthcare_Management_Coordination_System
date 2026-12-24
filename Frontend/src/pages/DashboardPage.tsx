import { useCallback, useEffect, useState } from 'react'
import {
  FiActivity,
  FiArrowRight,
  FiClock,
  FiDroplet,
  FiHeart,
  FiHome,
  FiInfo,
  FiMapPin,
  FiPause,
  FiPhone,
  FiShield,
  FiTruck,
  FiUserCheck,
  FiUsers,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'

type DoctorDashboardProfile = {
  id: number
  hospital_id: number
  hospital_name?: string
  hospital_city?: string
  hospital_address?: string
  hospital_phone?: string
  doctors_name: string
  specialization: string
  is_available: boolean
  fees?: string | number
  no_of_patients_booked?: number
  queue_status?: string
}

type DoctorDashboardStats = {
  total: number
  waiting: number
  calling: number
  in_consultation: number
  on_hold: number
  completed: number
}

type DoctorQueueOverview = {
  doctor: DoctorDashboardProfile | null
  profiles: DoctorDashboardProfile[]
  patients: Array<{ id: number; queue_status?: string }>
  stats?: DoctorDashboardStats
}

const ACTIVE_DOCTOR_STORAGE_KEY = 'carebridge_active_doctor_profile_id'

export function DashboardPage() {
  const { user } = useAuth()
  const role = user?.role || 'user'

  const [doctorContext, setDoctorContext] = useState<DoctorQueueOverview | null>(null)
  const [doctorSwitching, setDoctorSwitching] = useState(false)
  const [doctorError, setDoctorError] = useState('')

  const loadDoctorHospitalDashboard = useCallback(async (doctorId?: number | null) => {
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const savedId =
        doctorId ??
        (() => {
          try {
            const parsed = Number(localStorage.getItem(ACTIVE_DOCTOR_STORAGE_KEY))
            return Number.isInteger(parsed) && parsed > 0 ? parsed : null
          } catch {
            return null
          }
        })()
      const qs = savedId ? `?doctor_id=${savedId}` : ''
      const { data } = await api.get<DoctorQueueOverview>(`/api/doctor/queue${qs}`, { headers })
      setDoctorContext(data)
      setDoctorError('')
      if (data.doctor?.id) {
        try {
          localStorage.setItem(ACTIVE_DOCTOR_STORAGE_KEY, String(data.doctor.id))
        } catch {
          // Ignore storage errors
        }
      }
    } catch (err) {
      setDoctorError(getApiError(err))
    } finally {
      setDoctorSwitching(false)
    }
  }, [])

  useEffect(() => {
    if (role !== 'doctor') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        void loadDoctorHospitalDashboard()
      }
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [role, loadDoctorHospitalDashboard])

  const handleDoctorHospitalSwitch = (prof: DoctorDashboardProfile) => {
    if (prof.id === doctorContext?.doctor?.id) return
    setDoctorSwitching(true)
    try {
      localStorage.setItem(ACTIVE_DOCTOR_STORAGE_KEY, String(prof.id))
    } catch {
      // Ignore storage errors
    }
    void loadDoctorHospitalDashboard(prof.id)
  }

  const activeDoc = doctorContext?.doctor || null
  const docProfiles = doctorContext?.profiles || []
  const docStats = doctorContext?.stats
  const activeQueueCount = (doctorContext?.patients || []).filter((p) => {
    const st = p.queue_status || 'waiting'
    return st !== 'completed' && st !== 'skipped'
  }).length
  const doctorConsoleUrl = activeDoc
    ? `/doctor-dashboard?doctor_id=${activeDoc.id}&hospital_id=${activeDoc.hospital_id}`
    : '/doctor-dashboard'

  return (
    <main className="app-main">
      <div className="dashboard-heading">
        <div>
          <div className="eyebrow">{role.toUpperCase()} CARE PORTAL</div>
          <h1>System Overview</h1>
          <p>
            Welcome back, <strong>{user?.name}</strong>.{' '}
            {role === 'doctor' && activeDoc
              ? `Viewing hospital dashboard for ${activeDoc.hospital_name || `Hospital #${activeDoc.hospital_id}`}.`
              : 'Here is your operational control center.'}
          </p>
        </div>

        {role === 'admin' && (
          <Link className="button button-small" to="/admin">
            Admin Hub <FiArrowRight size={15} />
          </Link>
        )}
        {role === 'doctor' && (
          <Link className="button button-small" to={doctorConsoleUrl}>
            Doctor Queue Console <FiArrowRight size={15} />
          </Link>
        )}
        {(role === 'driver' || role === 'ambulance_driver') && (
          <div style={{ display: 'flex', gap: 10 }}>
            <Link className="button button-small" to="/ambulance-tasks">
              Driver Dispatch Home <FiArrowRight size={15} />
            </Link>
            <Link className="button button-small button-secondary" to="/driver/register">
              Onboarding & Docs <FiArrowRight size={15} />
            </Link>
          </div>
        )}
        {(role === 'user' || role === 'patient') && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link className="button button-small button-danger" to="/emergency">
              Emergency / Book Ambulance <FiArrowRight size={15} />
            </Link>
            <Link className="button button-small" to="/choose-doctor">
              Choose Doctor <FiArrowRight size={15} />
            </Link>
            <Link className="button button-small button-secondary" to="/blood-banks">
              Blood Donation Centres <FiArrowRight size={15} />
            </Link>
          </div>
        )}
        {(role === 'hospital' || role === 'hospital_admin' || role === 'ipd_desk') && (
          <div style={{ display: 'flex', gap: 10 }}>
            <Link className="button button-small" to="/ipd-desk">
              IPD, Blood Bank & Emergency Desk <FiArrowRight size={15} />
            </Link>
          </div>
        )}
      </div>

      {role === 'doctor' && activeDoc && (
        <section className="doctor-overview-hospital-card" aria-label="Doctor active hospital workspace">
          <div className="doctor-hospital-banner">
            <div className="doctor-hospital-icon">
              <FiHome size={22} />
            </div>
            <div className="doctor-hospital-copy">
              <span className="doctor-hospital-kicker">Active Hospital Dashboard</span>
              <div className="doctor-hospital-name">
                {activeDoc.hospital_name || `Hospital #${activeDoc.hospital_id}`}
              </div>
              <div className="doctor-hospital-meta">
                <span className="doctor-meta-chip spec">{activeDoc.specialization}</span>
                {activeDoc.hospital_city && (
                  <span className="doctor-meta-chip">
                    <FiMapPin size={12} /> {activeDoc.hospital_city}
                  </span>
                )}
                {activeDoc.hospital_phone && (
                  <span className="doctor-meta-chip">
                    <FiPhone size={12} /> {activeDoc.hospital_phone}
                  </span>
                )}
                <span className={`doctor-meta-chip ${activeDoc.is_available ? 'duty-on' : 'duty-off'}`}>
                  {activeDoc.is_available ? '● On Duty' : '○ Off Duty'}
                </span>
              </div>
              {activeDoc.hospital_address && (
                <div className="doctor-hospital-address">{activeDoc.hospital_address}</div>
              )}
            </div>
          </div>

          {docProfiles.length > 1 && (
            <div className="doctor-hospital-switcher" style={{ marginTop: 14, marginBottom: 0 }}>
              <div className="hospital-switcher-top">
                <div>
                  <span className="hospital-switcher-label">
                    Switch Hospital Dashboard ({docProfiles.length} Hospitals)
                  </span>
                  <p className="hospital-switcher-sub">
                    Switch hospitals to view that hospital&apos;s live queue metrics and open its console.
                  </p>
                </div>
                <select
                  aria-label="Switch active hospital on dashboard"
                  className="doctor-profile-select"
                  value={activeDoc.id}
                  disabled={doctorSwitching}
                  onChange={(e) => {
                    const matched = docProfiles.find((p) => p.id === Number(e.target.value))
                    if (matched) handleDoctorHospitalSwitch(matched)
                  }}
                >
                  {docProfiles.map((prof) => (
                    <option key={prof.id} value={prof.id}>
                      {prof.hospital_name || `Hospital #${prof.hospital_id}`}
                      {prof.hospital_city ? ` (${prof.hospital_city})` : ''} — {prof.specialization}
                    </option>
                  ))}
                </select>
              </div>

              <div className="hospital-switch-pills">
                {docProfiles.map((prof) => {
                  const isCurrent = prof.id === activeDoc.id
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      disabled={doctorSwitching}
                      className={`hospital-switch-pill ${isCurrent ? 'active' : ''}`}
                      onClick={() => handleDoctorHospitalSwitch(prof)}
                    >
                      <span className="hospital-switch-pill-main">
                        <span className="hospital-switch-pill-icon">
                          <FiHome size={15} />
                        </span>
                        <span className="hospital-switch-pill-text">
                          <strong>{prof.hospital_name || `Hospital #${prof.hospital_id}`}</strong>
                          <small>
                            {prof.hospital_city ? `${prof.hospital_city} · ` : ''}
                            {prof.specialization}
                          </small>
                        </span>
                      </span>
                      <span className="hospital-switch-pill-badges">
                        <span className={`hospital-duty-dot ${prof.is_available ? 'on' : 'off'}`}>
                          {prof.is_available ? 'On Duty' : 'Off Duty'}
                        </span>
                        <span className="hospital-booked-chip">
                          {prof.no_of_patients_booked ?? 0} queued
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {role === 'doctor' && doctorError && (
        <div className="form-alert" role="alert" style={{ marginBottom: 18 }}>
          <FiInfo size={16} /> {doctorError}
        </div>
      )}

      <section className="welcome-banner">
        <div className="welcome-copy">
          <div className="eyebrow">Emergency Healthcare Management System</div>
          <h2>Good to have you here, {user?.name ? user.name.split(' ')[0] : 'there'}.</h2>
          <p>
            Logged in with <strong>{role.toUpperCase()}</strong> authority
            {role === 'doctor' && activeDoc
              ? ` · Active at ${activeDoc.hospital_name || `Hospital #${activeDoc.hospital_id}`}`
              : ''}. Your connected tools and actions are ready below.
          </p>
        </div>

        <div className="role-badge-pill">
          <FiShield size={16} />
          <span>Verified {role.charAt(0).toUpperCase() + role.slice(1)}</span>
        </div>
      </section>

      {/* Real-time System Metrics (Per-Hospital for Doctors) */}
      {role === 'doctor' && activeDoc ? (
        <div className="metric-strip">
          <div className="metric-card">
            <div className="metric-icon teal">
              <FiUsers size={20} />
            </div>
            <div className="metric-data">
              <strong>{activeQueueCount}</strong>
              <span>Active in Queue ({activeDoc.hospital_name || `Hospital #${activeDoc.hospital_id}`})</span>
            </div>
          </div>

          <div className="metric-card">
            <div className="metric-icon amber">
              <FiClock size={20} />
            </div>
            <div className="metric-data">
              <strong>{docStats?.waiting ?? 0}</strong>
              <span>Waiting at Hospital</span>
            </div>
          </div>

          <div className="metric-card">
            <div className="metric-icon rose">
              <FiPause size={20} />
            </div>
            <div className="metric-data">
              <strong>{docStats?.on_hold ?? 0}</strong>
              <span>Patients On Hold</span>
            </div>
          </div>

          <div className="metric-card">
            <div className="metric-icon mint">
              <FiActivity size={20} />
            </div>
            <div className="metric-data">
              <strong>{docStats?.completed ?? 0}</strong>
              <span>Calls Completed</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="metric-strip">
          <div className="metric-card">
            <div className="metric-icon teal">
              <FiHome size={20} />
            </div>
            <div className="metric-data">
              <strong>24/7 ER</strong>
              <span>Trauma Centers Ready</span>
            </div>
          </div>

          <div className="metric-card">
            <div className="metric-icon rose">
              <FiTruck size={20} />
            </div>
            <div className="metric-data">
              <strong>100%</strong>
              <span>Fleet GPS Monitored</span>
            </div>
          </div>

          <div className="metric-card">
            <div className="metric-icon mint">
              <FiActivity size={20} />
            </div>
            <div className="metric-data">
              <strong>Priority 1</strong>
              <span>Triage Ready Response</span>
            </div>
          </div>

          <div className="metric-card">
            <div className="metric-icon amber">
              <FiUsers size={20} />
            </div>
            <div className="metric-data">
              <strong>Connected</strong>
              <span>Doctors, Drivers & Hospitals</span>
            </div>
          </div>
        </div>
      )}

      <h2 className="dashboard-section-title">Available Actions</h2>

      <div className="action-grid">
        {/* USER / PATIENT ACTIONS */}
        {(role === 'user' || role === 'patient') && (
          <>
            <Link className="action-card" to="/emergency" style={{ borderColor: '#fecaca', background: '#fffafa' }}>
              <span className="feature-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>
                <FiTruck size={20} />
              </span>
              <span className="action-copy">
                <h3>Emergency / Book Ambulance & IPD Bed</h3>
                <p>Check live ICU/Emergency/General beds, book an ambulance, and track live GPS arrival.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/choose-doctor">
              <span className="feature-icon">
                <FiActivity size={20} />
              </span>
              <span className="action-copy">
                <h3>Choose Doctor by Hospital & Dept</h3>
                <p>Select specialized physicians layer-by-layer and book for yourself or someone else.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/blood-banks" style={{ borderColor: '#fecaca', background: '#fffafa' }}>
              <span className="feature-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>
                <FiDroplet size={20} />
              </span>
              <span className="action-copy">
                <h3>Blood Donation Centres & Booking</h3>
                <p>View blood banks, live available blood groups, contact numbers, and book blood with prescription.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>
          </>
        )}

        {/* DOCTOR ACTIONS */}
        {role === 'doctor' && (
          <>
            <Link className="action-card" to={doctorConsoleUrl}>
              <span className="feature-icon">
                <FiHeart size={20} />
              </span>
              <span className="action-copy">
                <h3>
                  Doctor Queue &amp; Call Console
                  {activeDoc ? ` — ${activeDoc.hospital_name || `Hospital #${activeDoc.hospital_id}`}` : ''}
                </h3>
                <p>Call booked patients, hold queue, call next patient, and start or stop consultation calls.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/ipd-desk">
              <span className="feature-icon">
                <FiActivity size={20} />
              </span>
              <span className="action-copy">
                <h3>IPD Admissions & Referrals</h3>
                <p>View incoming hospital emergencies, bed availability, and refer OPD patients for admission.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>
          </>
        )}

        {/* DRIVER ACTIONS */}
        {(role === 'driver' || role === 'ambulance_driver') && (
          <>
            <Link className="action-card" to="/ambulance-tasks">
              <span className="feature-icon">
                <FiTruck size={20} />
              </span>
              <span className="action-copy">
                <h3>Driver Dispatch & Live Offers</h3>
                <p>Toggle ONLINE/OFFLINE availability, accept emergency offers, and stream live GPS.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/driver/register">
              <span className="feature-icon">
                <FiShield size={20} />
              </span>
              <span className="action-copy">
                <h3>Driver Registration & Documents</h3>
                <p>Submit driving license, vehicle registration, and verification compliance documents.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>
          </>
        )}

        {/* ADMIN ACTIONS */}
        {role === 'admin' && (
          <>
            <Link className="action-card" to="/admin?tab=hospitals">
              <span className="feature-icon">
                <FiHome size={20} />
              </span>
              <span className="action-copy">
                <h3>Hospital Facilities Setup</h3>
                <p>Register hospitals, configure emergency units, and manage total & ICU bed capacity.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/admin?tab=doctors">
              <span className="feature-icon">
                <FiUserCheck size={20} />
              </span>
              <span className="action-copy">
                <h3>Doctors & Staff Rosters</h3>
                <p>Assign clinicians to hospital facilities, set specializations, and duty readiness.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/admin?tab=ambulances">
              <span className="feature-icon">
                <FiTruck size={20} />
              </span>
              <span className="action-copy">
                <h3>Ambulance Fleet Units</h3>
                <p>Register BLS, ALS, and MICU vehicles with GPS telemetry and assigned drivers.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/manage-users">
              <span className="feature-icon">
                <FiUsers size={20} />
              </span>
              <span className="action-copy">
                <h3>User Accounts Directory</h3>
                <p>View registered system users, roles, phone records, and account security.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/ipd-desk">
              <span className="feature-icon">
                <FiActivity size={20} />
              </span>
              <span className="action-copy">
                <h3>Emergency & IPD Admissions</h3>
                <p>Monitor live emergency bookings, bed pools, and inpatient admissions across hospitals.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/admin/dispatch">
              <span className="feature-icon">
                <FiShield size={20} />
              </span>
              <span className="action-copy">
                <h3>Driver Verification & Dispatch Logs</h3>
                <p>Approve pending ambulance drivers, monitor online fleet, and inspect dispatch offers.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>
          </>
        )}

        {/* HOSPITAL ACTIONS */}
        {(role === 'hospital' || role === 'hospital_admin' || role === 'ipd_desk') && (
          <>
            <Link className="action-card" to="/ipd-desk">
              <span className="feature-icon">
                <FiTruck size={20} />
              </span>
              <span className="action-copy">
                <h3>IPD & Emergency Arrival Desk</h3>
                <p>Manage incoming emergency ambulances, reserved beds, and convert bookings to IPD admissions.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/ipd-desk">
              <span className="feature-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>
                <FiDroplet size={20} />
              </span>
              <span className="action-copy">
                <h3>Blood Bank Inventory & Requests</h3>
                <p>Add or update available and out-of-stock blood groups and inspect blood booking prescriptions.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>

            <Link className="action-card" to="/admin?tab=hospitals">
              <span className="feature-icon">
                <FiActivity size={20} />
              </span>
              <span className="action-copy">
                <h3>Hospital Capacity Management</h3>
                <p>Update live available beds, ICU ward readiness, and contact information.</p>
              </span>
              <FiArrowRight className="action-arrow" size={17} />
            </Link>
          </>
        )}
      </div>

      <div className="dashboard-note">
        <FiInfo size={16} />
        <span>
          Carebridge Emergency Coordination System · Logged in as{' '}
          <strong>{role.toUpperCase()}</strong> ({user?.name}).
        </span>
      </div>
    </main>
  )
}
