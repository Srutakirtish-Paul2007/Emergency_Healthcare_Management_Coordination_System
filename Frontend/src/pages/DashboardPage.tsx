import {
  FiActivity,
  FiArrowRight,
  FiDroplet,
  FiHeart,
  FiHome,
  FiInfo,
  FiShield,
  FiTruck,
  FiUserCheck,
  FiUsers,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'

export function DashboardPage() {
  const { user } = useAuth()
  const role = user?.role || 'user'

  return (
    <main className="app-main">
      <div className="dashboard-heading">
        <div>
          <div className="eyebrow">{role.toUpperCase()} CARE PORTAL</div>
          <h1>System Overview</h1>
          <p>
            Welcome back, <strong>{user?.name}</strong>. Here is your operational control center.
          </p>
        </div>

        {role === 'admin' && (
          <Link className="button button-small" to="/admin">
            Admin Hub <FiArrowRight size={15} />
          </Link>
        )}
        {role === 'doctor' && (
          <Link className="button button-small" to="/doctor-dashboard">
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

      <section className="welcome-banner">
        <div className="welcome-copy">
          <div className="eyebrow">Emergency Healthcare Management System</div>
          <h2>Good to have you here, {user?.name ? user.name.split(' ')[0] : 'there'}.</h2>
          <p>
            Logged in with <strong>{role.toUpperCase()}</strong> authority. Your connected tools and
            actions are ready below.
          </p>
        </div>

        <div className="role-badge-pill">
          <FiShield size={16} />
          <span>Verified {role.charAt(0).toUpperCase() + role.slice(1)}</span>
        </div>
      </section>

      {/* Real-time System Metrics */}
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
            <Link className="action-card" to="/doctor-dashboard">
              <span className="feature-icon">
                <FiHeart size={20} />
              </span>
              <span className="action-copy">
                <h3>Doctor Queue & Patient Call Console</h3>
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
