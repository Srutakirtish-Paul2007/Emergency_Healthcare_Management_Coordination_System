import { FiLogOut } from 'react-icons/fi'
import { NavLink } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useSocket } from '../hooks/useSocket'
import { Brand } from './Brand'

export function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, signOut } = useAuth()
  const { isConnected, socketId } = useSocket()
  const role = user?.role || 'user'

  const initials = (user?.name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  return (
    <div className="app-page">
      <header className="app-header">
        <div className="app-header-inner">
          <Brand />
          <nav className="app-nav" aria-label="Main navigation">
            <NavLink to="/dashboard" end>
              Overview
            </NavLink>

            {role === 'admin' && (
              <>
                <NavLink to="/admin">Admin Hub</NavLink>
                <NavLink to="/admin/dispatch">Driver Dispatch</NavLink>
                <NavLink to="/ipd-desk">IPD & Emergencies</NavLink>
                <NavLink to="/manage-users">User Directory</NavLink>
              </>
            )}

            {role === 'doctor' && (
              <>
                <NavLink to="/doctor-dashboard">Doctor Queue</NavLink>
                <NavLink to="/ipd-desk">IPD Admissions</NavLink>
                <NavLink to="/patients/new">New Intake</NavLink>
              </>
            )}

            {(role === 'driver' || role === 'ambulance_driver') && (
              <>
                <NavLink to="/ambulance-tasks">Driver Dispatch</NavLink>
                <NavLink to="/driver/register">Driver Onboarding</NavLink>
              </>
            )}

            {(role === 'hospital' || role === 'hospital_admin' || role === 'ipd_desk') && (
              <>
                <NavLink to="/ipd-desk">IPD & Emergency Desk</NavLink>
                <NavLink to="/patients/new">Patient Intake</NavLink>
                <NavLink to="/admin?tab=hospitals">Hospital Admin</NavLink>
              </>
            )}

            {(role === 'user' || role === 'patient') && (
              <>
                <NavLink to="/emergency">Emergency / Ambulance</NavLink>
                <NavLink to="/patients/new">Patient Profile</NavLink>
                <NavLink to="/choose-doctor">Find Doctor</NavLink>
              </>
            )}
          </nav>
          <div className="header-actions">
            <div
              className={`socket-badge ${isConnected ? 'online' : 'offline'}`}
              title={isConnected ? `Live WebSocket Connected (ID: ${socketId || 'active'})` : 'WebSocket Disconnected'}
            >
              <span className="socket-indicator-dot" />
              <span className="socket-label">{isConnected ? 'Live' : 'Offline'}</span>
            </div>
            <div className="dashboard-user">
              <span className="user-avatar">{initials || 'U'}</span>
              <div className="user-info-stacked">
                <span className="user-display-name">{user?.name}</span>
                <span className="user-role-label">{role}</span>
              </div>
            </div>
            <button className="logout-button" type="button" onClick={signOut}>
              <FiLogOut size={15} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>
      {children}
    </div>
  )
}
