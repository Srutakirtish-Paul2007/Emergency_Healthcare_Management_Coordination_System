import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  FiActivity,
  FiAlertCircle,
  FiAlertTriangle,
  FiArrowLeft,
  FiCheck,
  FiCheckCircle,
  FiClipboard,
  FiClock,
  FiFileText,
  FiFilter,
  FiHeart,
  FiHome,
  FiMapPin,
  FiPause,
  FiPhone,
  FiPhoneCall,
  FiPhoneOff,
  FiPlay,
  FiRefreshCw,
  FiSearch,
  FiSkipForward,
  FiSquare,
  FiUser,
  FiUsers,
  FiVolume2,
  FiVolumeX,
} from 'react-icons/fi'
import { Link, useSearchParams } from 'react-router-dom'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'
import { useAuth } from '../hooks/useAuth'
import { useSocket } from '../hooks/useSocket'

type QueueStatus = 'waiting' | 'calling' | 'in_consultation' | 'on_hold' | 'completed' | 'skipped'
type DoctorQueueState = 'idle' | 'active' | 'on_hold' | 'stopped'

type DoctorProfile = {
  id: number
  user_id?: number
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
  queue_status?: DoctorQueueState
  active_patient_id?: number | null
}

type PatientQueueRecord = {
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
  doctor_id?: number | null
  doctor_name?: string | null
  hospital_id?: number | null
  hospital_name?: string | null
  user_email?: string | null
  user_phone?: string | null
  queue_status?: QueueStatus
  called_at?: string | null
  consultation_started_at?: string | null
  consultation_ended_at?: string | null
}

type QueueStats = {
  total: number
  waiting: number
  calling: number
  in_consultation: number
  on_hold: number
  completed: number
}

type DoctorQueueResponse = {
  message?: string
  doctor: DoctorProfile | null
  profiles: DoctorProfile[]
  patients: PatientQueueRecord[]
  currentPatient: PatientQueueRecord | null
  nextWaitingPatient: PatientQueueRecord | null
  stats?: QueueStats
}

function formatDuration(startedAt?: string | null, nowMs?: number): string {
  if (!startedAt || !nowMs) return '00:00'
  const start = new Date(startedAt).getTime()
  if (Number.isNaN(start)) return '00:00'
  const totalSec = Math.max(0, Math.floor((nowMs - start) / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function formatDateTime(ts?: string | null): string {
  if (!ts) return '—'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

const ACTIVE_DOCTOR_STORAGE_KEY = 'carebridge_active_doctor_profile_id'

function getInitialDoctorProfileId(searchParams: URLSearchParams): number | null {
  const fromUrl = Number(searchParams.get('doctor_id'))
  if (Number.isInteger(fromUrl) && fromUrl > 0) return fromUrl
  try {
    const saved = Number(localStorage.getItem(ACTIVE_DOCTOR_STORAGE_KEY))
    if (Number.isInteger(saved) && saved > 0) return saved
  } catch {
    // Ignore storage access errors
  }
  return null
}

function saveActiveDoctorProfileId(doctorId: number) {
  try {
    localStorage.setItem(ACTIVE_DOCTOR_STORAGE_KEY, String(doctorId))
  } catch {
    // Ignore storage access errors
  }
}

export function DoctorPatientsPage() {
  const { user } = useAuth()
  const { socket, isConnected } = useSocket()
  const [searchParams, setSearchParams] = useSearchParams()

  const initialHospitalParam = Number(searchParams.get('hospital_id'))
  const initialHospitalId =
    Number.isInteger(initialHospitalParam) && initialHospitalParam > 0 ? initialHospitalParam : null

  const [doctor, setDoctor] = useState<DoctorProfile | null>(null)
  const [profiles, setProfiles] = useState<DoctorProfile[]>([])
  const [selectedDoctorId, setSelectedDoctorId] = useState<number | null>(() =>
    getInitialDoctorProfileId(searchParams)
  )
  const selectedDoctorIdRef = useRef<number | null>(selectedDoctorId)
  const [patients, setPatients] = useState<PatientQueueRecord[]>([])
  const [currentPatient, setCurrentPatient] = useState<PatientQueueRecord | null>(null)
  const [nextWaitingPatient, setNextWaitingPatient] = useState<PatientQueueRecord | null>(null)
  const [selectedPatient, setSelectedPatient] = useState<PatientQueueRecord | null>(null)
  const [stats, setStats] = useState<QueueStats>({
    total: 0,
    waiting: 0,
    calling: 0,
    in_consultation: 0,
    on_hold: 0,
    completed: 0,
  })

  const [isLoading, setIsLoading] = useState(true)
  const [isActionLoading, setIsActionLoading] = useState(false)
  const [error, setError] = useState('')
  const [notification, setNotification] = useState('')

  const [search, setSearch] = useState('')
  const [queueFilter, setQueueFilter] = useState<'all' | 'waiting' | 'active' | 'on_hold'>('all')
  const [voiceAnnounce, setVoiceAnnounce] = useState(true)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const showToast = useCallback((msg: string) => {
    setNotification(msg)
    window.setTimeout(() => {
      setNotification((prev) => (prev === msg ? '' : prev))
    }, 4000)
  }, [])

  const announcePatientCall = useCallback(
    (patientName: string, docName?: string, hospName?: string) => {
      if (!voiceAnnounce || typeof window === 'undefined' || !('speechSynthesis' in window)) return
      try {
        window.speechSynthesis.cancel()
        const text = `Calling patient ${patientName} for ${docName || 'doctor consultation'}${hospName ? ` at ${hospName}` : ''}.`
        const utterance = new SpeechSynthesisUtterance(text)
        utterance.rate = 0.96
        window.speechSynthesis.speak(utterance)
      } catch {
        // Ignore speech synthesis errors on unsupported browsers
      }
    },
    [voiceAnnounce]
  )

  const applyQueueResponse = useCallback((data: DoctorQueueResponse) => {
    setDoctor(data.doctor)
    setProfiles(data.profiles || [])
    // Exclude patients whose call was stopped (completed/skipped) from the calling queue UI while keeping them stored in DB
    const activeQueuePatients = (data.patients || []).filter((p) => {
      const qStatus = p.queue_status || 'waiting'
      return qStatus !== 'completed' && qStatus !== 'skipped'
    })
    setPatients(activeQueuePatients)
    setCurrentPatient(data.currentPatient || null)
    setNextWaitingPatient(data.nextWaitingPatient || null)
    if (data.stats) {
      setStats(data.stats)
    }

    if (data.doctor) {
      selectedDoctorIdRef.current = data.doctor.id
      setSelectedDoctorId(data.doctor.id)
      saveActiveDoctorProfileId(data.doctor.id)
    }

    setSelectedPatient((prev) => {
      if (activeQueuePatients.length === 0) return null
      if (data.currentPatient) {
        const activeMatch = activeQueuePatients.find((p) => p.id === data.currentPatient?.id)
        if (activeMatch && (!prev || prev.id === activeMatch.id)) return activeMatch
      }
      if (prev) {
        const stillActive = activeQueuePatients.find((p) => p.id === prev.id)
        if (stillActive) return stillActive
      }
      return data.currentPatient || activeQueuePatients[0]
    })
  }, [])

  const fetchDoctorQueue = useCallback(
    async (docIdOverride?: number | null, silent = false, hospIdOverride?: number | null) => {
      if (!silent) setIsLoading(true)
      setError('')
      try {
        const token = getAuthToken()
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        const targetDocId = docIdOverride !== undefined ? docIdOverride : selectedDoctorIdRef.current
        const params = new URLSearchParams()
        if (targetDocId) params.set('doctor_id', String(targetDocId))
        if (hospIdOverride) params.set('hospital_id', String(hospIdOverride))
        const qs = params.toString()
        const { data } = await api.get<DoctorQueueResponse>(`/api/doctor/queue${qs ? `?${qs}` : ''}`, { headers })
        applyQueueResponse(data)
      } catch (err) {
        setError(getApiError(err))
      } finally {
        if (!silent) setIsLoading(false)
      }
    },
    [applyQueueResponse]
  )

  const handleSwitchHospital = useCallback(
    (nextDoctorId: number, nextHospitalId?: number) => {
      if (!nextDoctorId || nextDoctorId === selectedDoctorIdRef.current) return
      const matched = profiles.find((p) => p.id === nextDoctorId)
      const resolvedHospId = nextHospitalId || matched?.hospital_id

      selectedDoctorIdRef.current = nextDoctorId
      setSelectedDoctorId(nextDoctorId)
      saveActiveDoctorProfileId(nextDoctorId)
      setSelectedPatient(null)
      setSearch('')
      setQueueFilter('all')
      setError('')
      setNotification('')

      const nextParams = new URLSearchParams(searchParams)
      nextParams.set('doctor_id', String(nextDoctorId))
      if (resolvedHospId) {
        nextParams.set('hospital_id', String(resolvedHospId))
      }
      setSearchParams(nextParams, { replace: true })

      void fetchDoctorQueue(nextDoctorId, false, resolvedHospId)
    },
    [fetchDoctorQueue, profiles, searchParams, setSearchParams]
  )

  useEffect(() => {
    const id = window.setTimeout(() => {
      void fetchDoctorQueue(selectedDoctorIdRef.current, false, initialHospitalId)
    }, 0)
    return () => window.clearTimeout(id)
  }, [fetchDoctorQueue, initialHospitalId])

  // Live consultation duration ticker when a call is active
  useEffect(() => {
    if (!currentPatient || currentPatient.queue_status !== 'in_consultation') return
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [currentPatient])

  // Subscribe to WebSocket updates for this doctor and hospital
  useEffect(() => {
    if (!socket || !doctor) return

    socket.emit('subscribe_doctor', doctor.id)
    if (doctor.hospital_id) {
      socket.emit('subscribe_hospital', doctor.hospital_id)
    }

    const handleQueueUpdate = (payload: { doctor_id?: number; doctors_name?: string; hospital_id?: number }) => {
      const sameDoctor =
        payload.doctor_id === doctor.id ||
        (payload.hospital_id === doctor.hospital_id &&
          payload.doctors_name?.trim().toLowerCase() === doctor.doctors_name.trim().toLowerCase())
      if (sameDoctor) {
        void fetchDoctorQueue(doctor.id, true)
      }
    }

    socket.on('doctor_queue_updated', handleQueueUpdate)
    socket.on('hospital_doctor_queue_updated', handleQueueUpdate)

    return () => {
      socket.emit('unsubscribe_doctor', doctor.id)
      if (doctor.hospital_id) {
        socket.emit('unsubscribe_hospital', doctor.hospital_id)
      }
      socket.off('doctor_queue_updated', handleQueueUpdate)
      socket.off('hospital_doctor_queue_updated', handleQueueUpdate)
    }
  }, [socket, doctor, fetchDoctorQueue])

  const runQueueAction = async (
    endpoint: string,
    body: Record<string, unknown> = {},
    onSuccess?: (data: DoctorQueueResponse) => void
  ) => {
    if (!doctor) return
    setIsActionLoading(true)
    setError('')
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.post<DoctorQueueResponse>(
        endpoint,
        { doctor_id: doctor.id, hospital_id: doctor.hospital_id, ...body },
        { headers }
      )
      applyQueueResponse(data)
      if (data.message) showToast(data.message)
      if (onSuccess) onSuccess(data)
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setIsActionLoading(false)
    }
  }

  const handleCallPatient = (patient: PatientQueueRecord) => {
    void runQueueAction('/api/doctor/queue/call', { patient_id: patient.id }, () => {
      announcePatientCall(patient.patient_name, doctor?.doctors_name, doctor?.hospital_name)
    })
  }

  const handleCallNext = () => {
    void runQueueAction('/api/doctor/queue/next', {}, (data) => {
      if (data.currentPatient) {
        announcePatientCall(data.currentPatient.patient_name, data.doctor?.doctors_name, data.doctor?.hospital_name)
      }
    })
  }

  const handleStartCall = (patientId?: number) => {
    void runQueueAction('/api/doctor/queue/start-call', patientId ? { patient_id: patientId } : {})
  }

  const handleStopCall = (patientId?: number, outcome: 'completed' | 'on_hold' | 'waiting' | 'skipped' = 'completed') => {
    void runQueueAction('/api/doctor/queue/stop-call', {
      ...(patientId ? { patient_id: patientId } : {}),
      outcome,
    })
  }

  const handleHoldQueueOrPatient = (patientId?: number) => {
    void runQueueAction('/api/doctor/queue/hold', patientId ? { patient_id: patientId, mode: 'patient' } : { mode: 'queue' })
  }

  const handleResumeQueueOrPatient = (patientId?: number) => {
    void runQueueAction('/api/doctor/queue/resume', patientId ? { patient_id: patientId } : {})
  }

  const handleStopQueue = () => {
    void runQueueAction('/api/doctor/queue/stop', {})
  }

  const handleToggleAvailability = () => {
    if (!doctor) return
    void runQueueAction('/api/doctor/queue/availability', { is_available: !doctor.is_available })
  }

  const filteredPatients = useMemo(() => {
    return patients.filter((p) => {
      const qStatus = p.queue_status || 'waiting'
      const matchesFilter =
        queueFilter === 'all' ||
        (queueFilter === 'waiting' && qStatus === 'waiting') ||
        (queueFilter === 'active' && (qStatus === 'calling' || qStatus === 'in_consultation')) ||
        (queueFilter === 'on_hold' && qStatus === 'on_hold')

      const q = search.trim().toLowerCase()
      const matchesSearch =
        !q ||
        p.patient_name.toLowerCase().includes(q) ||
        (p.blood_group || '').toLowerCase().includes(q) ||
        (p.medical_conditions || '').toLowerCase().includes(q) ||
        (p.emergency_contact_phone || '').toLowerCase().includes(q)

      return matchesFilter && matchesSearch
    })
  }, [patients, queueFilter, search])

  const doctorQueueStatus = doctor?.queue_status || 'idle'

  return (
    <main className="app-main">
      <Link className="text-link" to="/dashboard" style={{ display: 'inline-flex', gap: 7, marginBottom: 21 }}>
        <FiArrowLeft size={15} /> Back to dashboard
      </Link>

      {/* Top Doctor & Hospital Context Heading */}
      <div className="doctor-dashboard-header">
        <div className="doctor-dashboard-identity">
          <div className="eyebrow">
            <span className="eyebrow-dot" /> Doctor Consultation &amp; Queue Console
          </div>
          <h1>{doctor ? doctor.doctors_name : user?.name || 'Doctor Dashboard'}</h1>

          {doctor ? (
            <div className="doctor-hospital-banner" role="region" aria-label="Active hospital dashboard">
              <div className="doctor-hospital-icon">
                <FiHome size={22} />
              </div>
              <div className="doctor-hospital-copy">
                <span className="doctor-hospital-kicker">Active Hospital Dashboard</span>
                <div className="doctor-hospital-name">
                  {doctor.hospital_name || `Hospital #${doctor.hospital_id}`}
                </div>
                <div className="doctor-hospital-meta">
                  <span className="doctor-meta-chip spec">{doctor.specialization}</span>
                  {doctor.hospital_city && (
                    <span className="doctor-meta-chip">
                      <FiMapPin size={12} /> {doctor.hospital_city}
                    </span>
                  )}
                  {doctor.hospital_phone && (
                    <span className="doctor-meta-chip">
                      <FiPhone size={12} /> {doctor.hospital_phone}
                    </span>
                  )}
                  {doctor.fees !== undefined && doctor.fees !== null && doctor.fees !== '' && (
                    <span className="doctor-meta-chip">Fee: ₹{doctor.fees}</span>
                  )}
                  <span className={`doctor-meta-chip ${doctor.is_available ? 'duty-on' : 'duty-off'}`}>
                    {doctor.is_available ? '● On Duty' : '○ Off Duty'}
                  </span>
                </div>
                {doctor.hospital_address && (
                  <div className="doctor-hospital-address">{doctor.hospital_address}</div>
                )}
              </div>
            </div>
          ) : (
            <p>Manage live patient calls, queue holds, and next-patient progression from your hospital database.</p>
          )}
        </div>

        <div className="doctor-header-controls">
          <button
            type="button"
            className="button button-small button-secondary"
            onClick={() => setVoiceAnnounce((v) => !v)}
            title={voiceAnnounce ? 'Voice announcement enabled' : 'Voice announcement muted'}
          >
            {voiceAnnounce ? <FiVolume2 size={15} /> : <FiVolumeX size={15} />}
            {voiceAnnounce ? 'Voice On' : 'Voice Muted'}
          </button>

          {doctor && (
            <button
              type="button"
              className={`button button-small ${doctor.is_available ? '' : 'button-secondary'}`}
              disabled={isActionLoading}
              onClick={handleToggleAvailability}
            >
              <FiActivity size={15} />
              {doctor.is_available ? 'On Duty' : 'Off Duty'}
            </button>
          )}

          <button
            type="button"
            className="button button-small button-secondary"
            disabled={isLoading || isActionLoading}
            onClick={() => void fetchDoctorQueue()}
          >
            <FiRefreshCw size={15} className={isLoading ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* Multi-Hospital Switcher */}
      {profiles.length > 1 && (
        <section className="doctor-hospital-switcher" aria-label="Switch hospital dashboard">
          <div className="hospital-switcher-top">
            <div>
              <span className="hospital-switcher-label">
                Switch Hospital Dashboard ({profiles.length} Hospitals)
              </span>
              <p className="hospital-switcher-sub">
                Select a hospital to load its dedicated patient queue, active call console, and duty status.
              </p>
            </div>

            <select
              aria-label="Select hospital dashboard"
              className="doctor-profile-select"
              value={doctor?.id || ''}
              disabled={isLoading || isActionLoading}
              onChange={(e) => {
                const nextId = Number(e.target.value)
                handleSwitchHospital(nextId)
              }}
            >
              {profiles.map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.hospital_name || `Hospital #${prof.hospital_id}`}
                  {prof.hospital_city ? ` (${prof.hospital_city})` : ''} — {prof.specialization}
                </option>
              ))}
            </select>
          </div>

          <div className="hospital-switch-pills" role="tablist" aria-label="Hospital dashboards">
            {profiles.map((prof) => {
              const isActive = prof.id === doctor?.id
              return (
                <button
                  key={prof.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  disabled={isLoading || isActionLoading}
                  className={`hospital-switch-pill ${isActive ? 'active' : ''}`}
                  onClick={() => handleSwitchHospital(prof.id, prof.hospital_id)}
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
        </section>
      )}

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

      {/* Queue Metrics Strip */}
      <div className="metric-strip" style={{ marginBottom: 22 }}>
        <div className="metric-card">
          <div className="metric-icon teal">
            <FiUsers size={20} />
          </div>
          <div className="metric-data">
            <strong>{patients.length}</strong>
            <span>Active in Queue</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon amber">
            <FiClock size={20} />
          </div>
          <div className="metric-data">
            <strong>{stats.waiting}</strong>
            <span>Waiting in Queue</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon rose">
            <FiPause size={20} />
          </div>
          <div className="metric-data">
            <strong>{stats.on_hold}</strong>
            <span>Queue On Hold</span>
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-icon mint">
            <FiCheckCircle size={20} />
          </div>
          <div className="metric-data">
            <strong>{stats.completed}</strong>
            <span>Calls Completed</span>
          </div>
        </div>
      </div>

      {/* Live Call & Queue Master Control Stage */}
      {doctor && (
        <section className="doctor-call-console">
          <div className="console-top-row">
            <div className="console-status-group">
              <span className={`queue-state-badge state-${doctorQueueStatus}`}>
                <span className="queue-state-dot" />
                Queue Status: {doctorQueueStatus.replace('_', ' ').toUpperCase()}
              </span>
              <span className={`socket-badge ${isConnected ? 'online' : 'offline'}`}>
                <span className="socket-indicator-dot" />
                {isConnected ? 'Real-Time Sync Active' : 'Offline Mode'}
              </span>
            </div>

            <div className="console-master-actions">
              <button
                type="button"
                className="button button-small"
                disabled={isActionLoading || (stats.waiting === 0 && !currentPatient)}
                onClick={handleCallNext}
              >
                <FiSkipForward size={15} /> Call Next Patient
              </button>

              {doctorQueueStatus === 'on_hold' || doctorQueueStatus === 'stopped' ? (
                <button
                  type="button"
                  className="button button-small button-secondary"
                  disabled={isActionLoading}
                  onClick={() => handleResumeQueueOrPatient()}
                >
                  <FiPlay size={15} /> Resume Queue
                </button>
              ) : (
                <button
                  type="button"
                  className="button button-small button-amber"
                  disabled={isActionLoading}
                  onClick={() => handleHoldQueueOrPatient()}
                >
                  <FiPause size={15} /> Hold Queue
                </button>
              )}

              <button
                type="button"
                className="button button-small button-danger"
                disabled={isActionLoading || doctorQueueStatus === 'stopped'}
                onClick={handleStopQueue}
              >
                <FiSquare size={14} /> Stop Queue
              </button>
            </div>
          </div>

          <div className="console-active-stage">
            {currentPatient ? (
              <div className="active-call-card">
                <div className="active-call-main">
                  <div className={`call-avatar-ring ${currentPatient.queue_status === 'in_consultation' ? 'live' : 'ringing'}`}>
                    <FiPhoneCall size={22} />
                  </div>
                  <div>
                    <div className="active-call-eyebrow">
                      {currentPatient.queue_status === 'in_consultation'
                        ? `ACTIVE CALL IN PROGRESS · ${formatDuration(currentPatient.consultation_started_at, nowMs)}`
                        : 'CURRENTLY CALLING PATIENT'}
                    </div>
                    <h2>{currentPatient.patient_name}</h2>
                    <p>
                      Record #{currentPatient.id} · Blood Group:{' '}
                      <strong>{currentPatient.blood_group || 'N/A'}</strong> · Conditions:{' '}
                      <strong>{currentPatient.medical_conditions || 'Routine consultation'}</strong>
                    </p>
                    {currentPatient.allergies && (
                      <small className="active-allergy-note">
                        <FiAlertTriangle size={13} /> Allergies: {currentPatient.allergies}
                      </small>
                    )}
                  </div>
                </div>

                <div className="active-call-actions">
                  {currentPatient.queue_status === 'calling' ? (
                    <button
                      type="button"
                      className="button button-small"
                      disabled={isActionLoading}
                      onClick={() => handleStartCall(currentPatient.id)}
                    >
                      <FiPlay size={15} /> Start Call
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button button-small button-danger"
                      disabled={isActionLoading}
                      onClick={() => handleStopCall(currentPatient.id, 'completed')}
                    >
                      <FiPhoneOff size={15} /> Stop Call
                    </button>
                  )}

                  <button
                    type="button"
                    className="button button-small button-amber"
                    disabled={isActionLoading}
                    onClick={() => handleHoldQueueOrPatient(currentPatient.id)}
                  >
                    <FiPause size={15} /> Hold Patient
                  </button>

                  {currentPatient.queue_status === 'calling' && (
                    <button
                      type="button"
                      className="button button-small button-secondary"
                      disabled={isActionLoading}
                      onClick={() => handleStopCall(currentPatient.id, 'completed')}
                    >
                      <FiPhoneOff size={15} /> Stop / Complete
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="active-call-empty">
                <div>
                  <strong>No Patient Currently On Call</strong>
                  <p>
                    {nextWaitingPatient
                      ? `Next in queue: ${nextWaitingPatient.patient_name} (ID #${nextWaitingPatient.id}). Click "Call Next Patient" or select anyone below.`
                      : 'All booked patients for your profile in this hospital have been attended or the queue is clear.'}
                  </p>
                </div>
                {nextWaitingPatient && (
                  <button
                    type="button"
                    className="button button-small"
                    disabled={isActionLoading}
                    onClick={() => handleCallPatient(nextWaitingPatient)}
                  >
                    <FiPhoneCall size={15} /> Call {nextWaitingPatient.patient_name}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Search & Queue Filter Bar */}
      <div className="doctor-control-bar">
        <div className="search-field-wrap" style={{ flex: 1 }}>
          <FiSearch size={16} />
          <input
            type="text"
            placeholder="Search patient by name, blood group, conditions, or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="filter-pill-group">
          <FiFilter size={15} style={{ color: 'var(--muted)', marginRight: 4 }} />
          <button
            type="button"
            className={`pill-btn ${queueFilter === 'all' ? 'active' : ''}`}
            onClick={() => setQueueFilter('all')}
          >
            All ({patients.length})
          </button>
          <button
            type="button"
            className={`pill-btn urgent ${queueFilter === 'waiting' ? 'active' : ''}`}
            onClick={() => setQueueFilter('waiting')}
          >
            Waiting ({stats.waiting})
          </button>
          <button
            type="button"
            className={`pill-btn critical ${queueFilter === 'active' ? 'active' : ''}`}
            onClick={() => setQueueFilter('active')}
          >
            Active Call ({stats.calling + stats.in_consultation})
          </button>
          <button
            type="button"
            className={`pill-btn urgent ${queueFilter === 'on_hold' ? 'active' : ''}`}
            onClick={() => setQueueFilter('on_hold')}
          >
            On Hold ({stats.on_hold})
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Queue List + Patient Clinical Dossier */}
      <div className="doctor-layout-grid">
        <section className="patient-cards-list">
          {filteredPatients.map((patient, index) => {
            const isSelected = selectedPatient?.id === patient.id
            const qStatus = patient.queue_status || 'waiting'

            return (
              <div
                key={patient.id}
                role="button"
                tabIndex={0}
                className={`patient-queue-card ${isSelected ? 'selected' : ''} ${
                  qStatus === 'in_consultation' || qStatus === 'calling' ? 'card-calling' : ''
                }`}
                onClick={() => setSelectedPatient(patient)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setSelectedPatient(patient)
                }}
              >
                <div className="patient-card-header">
                  <div>
                    <h3 className="patient-card-name">
                      <span className="queue-order-chip">#{index + 1}</span>
                      {patient.patient_name}
                    </h3>
                    <span className="patient-card-sub">
                      Patient ID #{patient.id} · {patient.gender.toUpperCase()} · DOB:{' '}
                      {patient.date_of_birth ? new Date(patient.date_of_birth).toLocaleDateString() : 'N/A'}
                    </span>
                  </div>
                  <span className={`queue-pill queue-${qStatus}`}>
                    {qStatus.replace('_', ' ').toUpperCase()}
                  </span>
                </div>

                <div className="patient-card-tags">
                  <span className="blood-tag">Blood: {patient.blood_group || 'N/A'}</span>
                  <span className="location-tag">
                    {patient.hospital_name || doctor?.hospital_name || `Hospital #${patient.hospital_id}`}
                  </span>
                  <span className="location-tag">{patient.doctor_name || doctor?.doctors_name}</span>
                </div>

                <p className="patient-card-summary">
                  <strong>Conditions:</strong> {patient.medical_conditions || 'No conditions recorded'}
                </p>

                {/* Inline Queue & Call Action Controls per Patient */}
                <div className="patient-card-actions" onClick={(e) => e.stopPropagation()}>
                  {(qStatus === 'waiting' || qStatus === 'on_hold') && (
                    <button
                      type="button"
                      className="small-action-btn primary"
                      disabled={isActionLoading}
                      onClick={() => handleCallPatient(patient)}
                    >
                      <FiPhoneCall size={13} /> Call Patient
                    </button>
                  )}

                  {qStatus === 'calling' && (
                    <button
                      type="button"
                      className="small-action-btn primary"
                      disabled={isActionLoading}
                      onClick={() => handleStartCall(patient.id)}
                    >
                      <FiPlay size={13} /> Start Call
                    </button>
                  )}

                  {(qStatus === 'calling' || qStatus === 'in_consultation') && (
                    <button
                      type="button"
                      className="small-action-btn danger"
                      disabled={isActionLoading}
                      onClick={() => handleStopCall(patient.id, 'completed')}
                    >
                      <FiPhoneOff size={13} /> Stop Call
                    </button>
                  )}

                  {(qStatus === 'waiting' || qStatus === 'calling' || qStatus === 'in_consultation') && (
                    <button
                      type="button"
                      className="small-action-btn amber"
                      disabled={isActionLoading}
                      onClick={() => handleHoldQueueOrPatient(patient.id)}
                    >
                      <FiPause size={13} /> Hold
                    </button>
                  )}

                  {(qStatus === 'on_hold' || qStatus === 'completed' || qStatus === 'skipped') && (
                    <button
                      type="button"
                      className="small-action-btn"
                      disabled={isActionLoading}
                      onClick={() => handleResumeQueueOrPatient(patient.id)}
                    >
                      <FiRefreshCw size={13} /> Move to Waiting
                    </button>
                  )}
                </div>
              </div>
            )
          })}

          {!isLoading && filteredPatients.length === 0 && (
            <div className="empty-state-box">
              <FiClipboard size={32} />
              <p>
                {patients.length === 0
                  ? `No patients booked for ${doctor?.doctors_name || 'this doctor'} at ${
                      doctor?.hospital_name || 'this hospital'
                    } yet.`
                  : 'No patients match the selected queue filter or search.'}
              </p>
            </div>
          )}
        </section>

        {/* Right Side: Selected Patient Clinical Dossier */}
        {selectedPatient ? (
          <aside className="clinical-dossier-panel">
            <div className="dossier-header">
              <span className="dossier-avatar">{selectedPatient.patient_name[0]}</span>
              <div>
                <h2>{selectedPatient.patient_name}</h2>
                <div className="dossier-meta">
                  <span>Record ID #{selectedPatient.id}</span>
                  <span>·</span>
                  <span>
                    Blood: <strong>{selectedPatient.blood_group || 'N/A'}</strong>
                  </span>
                  <span>·</span>
                  <span>{selectedPatient.gender.toUpperCase()}</span>
                </div>
              </div>
            </div>

            <div className="dossier-actions-bar">
              <span className="dossier-status-label">
                Queue Status:{' '}
                <strong>{(selectedPatient.queue_status || 'waiting').replace('_', ' ').toUpperCase()}</strong>
              </span>
              <div className="action-buttons-wrap">
                <button
                  type="button"
                  className="small-action-btn primary"
                  disabled={isActionLoading}
                  onClick={() => handleCallPatient(selectedPatient)}
                >
                  <FiPhoneCall size={13} /> Call
                </button>
                <button
                  type="button"
                  className="small-action-btn primary"
                  disabled={isActionLoading}
                  onClick={() => handleStartCall(selectedPatient.id)}
                >
                  <FiPlay size={13} /> Start Call
                </button>
                <button
                  type="button"
                  className="small-action-btn amber"
                  disabled={isActionLoading}
                  onClick={() => handleHoldQueueOrPatient(selectedPatient.id)}
                >
                  <FiPause size={13} /> Hold
                </button>
                <button
                  type="button"
                  className="small-action-btn danger"
                  disabled={isActionLoading}
                  onClick={() => handleStopCall(selectedPatient.id, 'completed')}
                >
                  <FiPhoneOff size={13} /> Stop Call
                </button>
              </div>
            </div>

            <div className="dossier-sections">
              <div className="dossier-item" style={{ background: '#f0fdf4', borderColor: '#bbf7d0' }}>
                <div className="item-title" style={{ color: '#166534', fontWeight: 700 }}>
                  <FiUser size={15} /> Assigned Doctor & Hospital
                </div>
                <p>
                  <strong>{selectedPatient.doctor_name || doctor?.doctors_name}</strong>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--teal-dark)', fontWeight: 600, marginTop: 2 }}>
                    Hospital: {selectedPatient.hospital_name || doctor?.hospital_name || `Hospital #${selectedPatient.hospital_id}`}
                  </span>
                  <span style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                    Called: {formatDateTime(selectedPatient.called_at)} · Started:{' '}
                    {formatDateTime(selectedPatient.consultation_started_at)} · Ended:{' '}
                    {formatDateTime(selectedPatient.consultation_ended_at)}
                  </span>
                </p>
              </div>

              <div className="dossier-item alert-item">
                <div className="item-title">
                  <FiAlertTriangle size={15} /> Known Allergies
                </div>
                <p>{selectedPatient.allergies || 'No known allergies reported'}</p>
              </div>

              <div className="dossier-item">
                <div className="item-title">
                  <FiHeart size={15} /> Medical Conditions & Symptoms
                </div>
                <p>{selectedPatient.medical_conditions || 'No medical conditions noted'}</p>
              </div>

              <div className="dossier-item">
                <div className="item-title">
                  <FiPhone size={15} /> Emergency Contact
                </div>
                <p>
                  <strong>{selectedPatient.emergency_contact_name}</strong>
                  <br />
                  <a href={`tel:${selectedPatient.emergency_contact_phone}`} className="phone-link">
                    {selectedPatient.emergency_contact_phone}
                  </a>
                </p>
              </div>

              <div className="dossier-item">
                <div className="item-title">
                  <FiFileText size={15} /> Residential Address
                </div>
                <p>{selectedPatient.address}</p>
              </div>
            </div>
          </aside>
        ) : (
          <aside className="clinical-dossier-panel">
            <div className="empty-state-box">
              <FiUser size={30} />
              <p>Select a patient from the queue to review their medical dossier and call controls.</p>
            </div>
          </aside>
        )}
      </div>
    </main>
  )
}
