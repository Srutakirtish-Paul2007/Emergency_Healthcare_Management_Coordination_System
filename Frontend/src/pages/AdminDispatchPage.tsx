import { useCallback, useEffect, useState } from 'react'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiCheckCircle,
  FiClock,
  FiFileText,
  FiMapPin,
  FiRefreshCw,
  FiShield,
  FiTruck,
  FiXCircle,
} from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { CopyLinkAction } from '../components/CopyLinkAction'
import { getAuthToken } from '../context/authStorage'
import { useSocket } from '../hooks/useSocket'

type PendingDriver = {
  id: number
  user_id: number
  driver_name: string
  driver_email: string
  driver_phone: string
  license_number: string
  license_expiry: string
  vehicle_type: string
  vehicle_reg_number: string
  photo_url?: string | null
  verification_status: 'PENDING' | 'VERIFIED' | 'REJECTED'
  cancel_count: number
  linked_vehicle_number?: string | null
  documents: Array<{ id: number; doc_type: string; file_url: string; uploaded_at: string }>
}

type OnlineDriver = {
  driver_profile_id: number
  user_id: number
  driver_name: string
  driver_phone: string
  vehicle_type: string
  vehicle_reg_number: string
  status: string
  current_lat: string | number | null
  current_lng: string | number | null
  last_seen_at: string
  cancel_count: number
}

type DispatchLogItem = {
  id: number
  booking_id: number
  driver_name: string
  vehicle_reg_number: string
  patient_name: string
  emergency_type: string
  booking_status: string
  distance_km: string | number | null
  status: string
  offered_at: string
  responded_at?: string | null
  expires_at: string
}

export function AdminDispatchPage() {
  const { socket, isConnected } = useSocket()

  const [drivers, setDrivers] = useState<PendingDriver[]>([])
  const [onlineDrivers, setOnlineDrivers] = useState<OnlineDriver[]>([])
  const [dispatchLogs, setDispatchLogs] = useState<DispatchLogItem[]>([])
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'VERIFIED' | 'REJECTED' | 'ALL'>('ALL')
  const [activeTab, setActiveTab] = useState<'verification' | 'online' | 'logs'>('verification')

  const [isLoading, setIsLoading] = useState(true)
  const [isActionLoading, setIsActionLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadData = useCallback(async () => {
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const [drvRes, ovRes] = await Promise.all([
        api.get<{ drivers: PendingDriver[] }>(`/api/drv_dispatch/admin/pending?status=${statusFilter}`, { headers }),
        api.get<{ onlineDrivers: OnlineDriver[]; dispatchLogs: DispatchLogItem[] }>(
          '/api/drv_dispatch/admin/overview',
          { headers }
        ),
      ])
      setError('')
      setDrivers(drvRes.data.drivers || [])
      setOnlineDrivers(ovRes.data.onlineDrivers || [])
      setDispatchLogs(ovRes.data.dispatchLogs || [])
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsLoading(false)
    }
  }, [statusFilter])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadData()
    }, 0)
    return () => window.clearTimeout(id)
  }, [loadData])

  useEffect(() => {
    if (!socket) return
    socket.emit('join_drivers_online', { role: 'admin' })
    const refresh = () => void loadData()
    socket.on('drivers:online_updated', refresh)
    socket.on('emergency_system_updated', refresh)
    return () => {
      socket.emit('leave_drivers_online')
      socket.off('drivers:online_updated', refresh)
      socket.off('emergency_system_updated', refresh)
    }
  }, [socket, loadData])

  const handleVerify = async (driverId: number, status: 'VERIFIED' | 'REJECTED') => {
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.patch<{ message: string }>(
        `/api/drv_dispatch/admin/${driverId}/verify`,
        { status, note: status === 'REJECTED' ? 'Rejected by admin verification queue' : 'Verified for emergency fleet' },
        { headers }
      )
      setNotice(data.message)
      await loadData()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  return (
    <main className="app-main">
      <Link className="text-link" to="/admin" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to Admin Hub
      </Link>

      <div className="doctor-dashboard-header">
        <div>
          <div className="eyebrow">Rapido-Style Dispatch Operations</div>
          <h1>Driver Verification & Live Dispatch Logs</h1>
          <p>Approve ambulance drivers, monitor online fleet positions, and audit dispatch offers.</p>
        </div>

        <div className="doctor-header-controls">
          <span className={`socket-badge ${isConnected ? 'online' : 'offline'}`}>
            <span className="socket-indicator-dot" />
            {isConnected ? 'Live Dispatch Monitor' : 'Offline'}
          </span>
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => void loadData()}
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
      {notice && (
        <div className="form-alert success" role="status" style={{ marginBottom: 18 }}>
          <FiCheck size={17} /> {notice}
        </div>
      )}

      <div className="metric-strip" style={{ marginBottom: 22 }}>
        <div className="metric-card">
          <div className="metric-icon amber">
            <FiClock size={20} />
          </div>
          <div className="metric-data">
            <strong>{drivers.filter((d) => d.verification_status === 'PENDING').length}</strong>
            <span>Pending Verification</span>
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-icon mint">
            <FiTruck size={20} />
          </div>
          <div className="metric-data">
            <strong>{onlineDrivers.length}</strong>
            <span>Drivers Currently Online</span>
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-icon teal">
            <FiShield size={20} />
          </div>
          <div className="metric-data">
            <strong>{dispatchLogs.length}</strong>
            <span>Recent Dispatch Offers</span>
          </div>
        </div>
      </div>

      <div className="doctor-control-bar" style={{ marginBottom: 22 }}>
        <div className="filter-pill-group">
          <button
            type="button"
            className={`pill-btn ${activeTab === 'verification' ? 'active' : ''}`}
            onClick={() => setActiveTab('verification')}
          >
            Verification Queue ({drivers.length})
          </button>
          <button
            type="button"
            className={`pill-btn ${activeTab === 'online' ? 'active' : ''}`}
            onClick={() => setActiveTab('online')}
          >
            Online Drivers ({onlineDrivers.length})
          </button>
          <button
            type="button"
            className={`pill-btn ${activeTab === 'logs' ? 'active' : ''}`}
            onClick={() => setActiveTab('logs')}
          >
            Dispatch Logs ({dispatchLogs.length})
          </button>
        </div>
      </div>

      {activeTab === 'verification' && (
        <section className="doctor-call-console">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <h2 style={{ margin: 0, fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>Driver Onboarding Queue</h2>
            <select
              aria-label="Filter verification status"
              className="doctor-profile-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'PENDING' | 'VERIFIED' | 'REJECTED' | 'ALL')}
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING">Pending Review</option>
              <option value="VERIFIED">Verified</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>

          <div className="table-responsive">
            <table className="user-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Driver & Contact</th>
                  <th>License & Vehicle</th>
                  <th>Documents</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {drivers.map((d) => (
                  <tr key={d.id}>
                    <td>#{d.id}</td>
                    <td>
                      <strong>{d.driver_name}</strong>
                      <small style={{ display: 'block', color: 'var(--muted)' }}>
                        {d.driver_phone} · {d.driver_email}
                      </small>
                      <small style={{ color: '#b45309' }}>Cancel count: {d.cancel_count || 0}</small>
                    </td>
                    <td>
                      <strong>{d.vehicle_reg_number}</strong> ({d.vehicle_type})
                      <small style={{ display: 'block', color: 'var(--muted)' }}>
                        Lic: {d.license_number} (Exp: {new Date(d.license_expiry).toLocaleDateString()})
                      </small>
                    </td>
                    <td>
                      {d.photo_url && (
                        <div style={{ fontSize: 11.5, marginBottom: 6 }}>
                          <strong>DRIVER PHOTO</strong>:{' '}
                          <span className="url-preview-text">{d.photo_url}</span>
                          <div style={{ marginTop: 4 }}>
                            <CopyLinkAction url={d.photo_url} label="Copy Photo URL" />
                          </div>
                        </div>
                      )}
                      {d.documents.length > 0 ? (
                        d.documents.map((doc) => (
                          <div key={doc.id} style={{ fontSize: 11.5, marginBottom: 6 }}>
                            <FiFileText size={11} /> <strong>{doc.doc_type}</strong>:{' '}
                            <span className="url-preview-text">{doc.file_url}</span>
                            <div style={{ marginTop: 4 }}>
                              <CopyLinkAction url={doc.file_url} label="Copy Link" />
                            </div>
                          </div>
                        ))
                      ) : !d.photo_url ? (
                        <small style={{ color: 'var(--muted)' }}>No docs uploaded</small>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`queue-pill ${
                          d.verification_status === 'VERIFIED'
                            ? 'queue-in_consultation'
                            : d.verification_status === 'REJECTED'
                            ? 'queue-on_hold'
                            : 'queue-calling'
                        }`}
                      >
                        {d.verification_status}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {d.verification_status !== 'VERIFIED' && (
                          <button
                            type="button"
                            className="small-action-btn primary"
                            disabled={isActionLoading}
                            onClick={() => void handleVerify(d.id, 'VERIFIED')}
                          >
                            <FiCheckCircle size={13} /> Verify
                          </button>
                        )}
                        {d.verification_status !== 'REJECTED' && (
                          <button
                            type="button"
                            className="small-action-btn danger"
                            disabled={isActionLoading}
                            onClick={() => void handleVerify(d.id, 'REJECTED')}
                          >
                            <FiXCircle size={13} /> Reject
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {drivers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="empty-table-cell">
                      No driver profiles found for filter {statusFilter}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === 'online' && (
        <section className="doctor-call-console">
          <h2 style={{ margin: '0 0 14px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>Online Fleet Drivers</h2>
          <div className="table-responsive">
            <table className="user-table">
              <thead>
                <tr>
                  <th>Driver</th>
                  <th>Vehicle</th>
                  <th>Status</th>
                  <th>Current GPS</th>
                  <th>Last Heartbeat</th>
                </tr>
              </thead>
              <tbody>
                {onlineDrivers.map((d) => (
                  <tr key={d.driver_profile_id}>
                    <td>
                      <strong>{d.driver_name}</strong>
                      <small style={{ display: 'block', color: 'var(--muted)' }}>{d.driver_phone}</small>
                    </td>
                    <td>
                      <strong>{d.vehicle_reg_number}</strong> ({d.vehicle_type})
                    </td>
                    <td>
                      <span className={`queue-pill ${d.status === 'ON_TRIP' ? 'queue-calling' : 'queue-in_consultation'}`}>
                        {d.status}
                      </span>
                    </td>
                    <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                      <FiMapPin size={12} /> {d.current_lat}, {d.current_lng}
                    </td>
                    <td>{d.last_seen_at ? new Date(d.last_seen_at).toLocaleTimeString() : '—'}</td>
                  </tr>
                ))}
                {onlineDrivers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty-table-cell">
                      No drivers are currently ONLINE.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {activeTab === 'logs' && (
        <section className="doctor-call-console">
          <h2 style={{ margin: '0 0 14px', fontFamily: 'Manrope, sans-serif', fontSize: 19 }}>Dispatch Offer Audit Logs</h2>
          <div className="table-responsive">
            <table className="user-table">
              <thead>
                <tr>
                  <th>Offer</th>
                  <th>Booking</th>
                  <th>Driver</th>
                  <th>Distance</th>
                  <th>Offer Status</th>
                  <th>Offered At</th>
                </tr>
              </thead>
              <tbody>
                {dispatchLogs.map((log) => (
                  <tr key={log.id}>
                    <td>#{log.id}</td>
                    <td>
                      <strong>#{log.booking_id}</strong> — {log.patient_name}
                      <small style={{ display: 'block', color: 'var(--muted)' }}>
                        {log.emergency_type} ({log.booking_status})
                      </small>
                    </td>
                    <td>
                      <strong>{log.driver_name}</strong> ({log.vehicle_reg_number})
                    </td>
                    <td>{log.distance_km != null ? `${log.distance_km} km` : '—'}</td>
                    <td>
                      <span className="queue-pill queue-waiting">{log.status}</span>
                    </td>
                    <td>{new Date(log.offered_at).toLocaleString()}</td>
                  </tr>
                ))}
                {dispatchLogs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="empty-table-cell">
                      No dispatch offers logged yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  )
}
