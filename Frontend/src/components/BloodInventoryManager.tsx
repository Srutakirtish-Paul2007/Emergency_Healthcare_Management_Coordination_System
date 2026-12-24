import { useState } from 'react'
import { FiAlertCircle, FiCheck, FiDroplet, FiTrash2 } from 'react-icons/fi'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'

export const ALL_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const

export type BloodInventoryItem = {
  id?: number
  hospital_id?: number
  blood_group: string
  status: 'AVAILABLE' | 'OUT_OF_STOCK'
  units_available: number
}

export function BloodInventoryManager({
  hospitalId,
  hospitalName,
  inventory,
  onUpdated,
}: {
  hospitalId: number
  hospitalName?: string
  inventory: BloodInventoryItem[]
  onUpdated: () => void | Promise<void>
}) {
  const [unitsDraft, setUnitsDraft] = useState<Record<string, number>>({})
  const [busyGroup, setBusyGroup] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const invMap = new Map<string, BloodInventoryItem>()
  for (const row of inventory) {
    invMap.set(row.blood_group, row)
  }

  const updateGroup = async (bloodGroup: string, status: 'AVAILABLE' | 'OUT_OF_STOCK') => {
    setError('')
    setNotice('')
    setBusyGroup(bloodGroup)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const existing = invMap.get(bloodGroup)
      const draftUnits = unitsDraft[bloodGroup]
      const units =
        status === 'OUT_OF_STOCK'
          ? 0
          : Math.max(1, draftUnits !== undefined ? draftUnits : existing?.units_available || 5)

      await api.put(
        `/api/blood-banks/hospitals/${hospitalId}/inventory`,
        {
          items: [
            {
              blood_group: bloodGroup,
              status,
              units_available: units,
            },
          ],
        },
        { headers }
      )
      setNotice(
        `${bloodGroup} marked ${status === 'AVAILABLE' ? `Available (${units} units)` : 'Out of Stock'}.`
      )
      await onUpdated()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setBusyGroup(null)
    }
  }

  const removeGroup = async (bloodGroup: string) => {
    setError('')
    setNotice('')
    setBusyGroup(bloodGroup)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.delete(
        `/api/blood-banks/hospitals/${hospitalId}/inventory/${encodeURIComponent(bloodGroup)}`,
        { headers }
      )
      setNotice(`Removed ${bloodGroup} from stock list.`)
      await onUpdated()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setBusyGroup(null)
    }
  }

  return (
    <div className="blood-manager-panel">
      <div className="blood-manager-header">
        <div>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
            <FiDroplet size={16} style={{ color: '#dc2626' }} />
            Blood Group Inventory{hospitalName ? ` — ${hospitalName}` : ''}
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
            Add blood groups, update available units, or mark groups as Out of Stock.
          </p>
        </div>
      </div>

      {error && (
        <div className="form-alert" role="alert" style={{ marginTop: 10, marginBottom: 10 }}>
          <FiAlertCircle size={15} /> {error}
        </div>
      )}
      {notice && (
        <div className="form-alert success" role="status" style={{ marginTop: 10, marginBottom: 10 }}>
          <FiCheck size={15} /> {notice}
        </div>
      )}

      <div className="blood-stock-grid">
        {ALL_BLOOD_GROUPS.map((bg) => {
          const entry = invMap.get(bg)
          const isBusy = busyGroup === bg
          const currentUnits =
            unitsDraft[bg] !== undefined
              ? unitsDraft[bg]
              : entry
              ? entry.units_available
              : 5

          return (
            <div
              key={bg}
              className={`blood-stock-card ${
                entry?.status === 'AVAILABLE'
                  ? 'is-available'
                  : entry?.status === 'OUT_OF_STOCK'
                  ? 'is-out'
                  : ''
              }`}
            >
              <div className="blood-stock-top">
                <strong className="blood-type-badge">{bg}</strong>
                <span
                  className={`status-pill ${
                    entry?.status === 'AVAILABLE'
                      ? 'online'
                      : entry?.status === 'OUT_OF_STOCK'
                      ? 'offline'
                      : 'busy'
                  }`}
                >
                  {entry ? (entry.status === 'AVAILABLE' ? 'Available' : 'Out of Stock') : 'Not Listed'}
                </span>
              </div>

              <div className="blood-units-row">
                <label htmlFor={`units-${hospitalId}-${bg}`}>Units</label>
                <input
                  id={`units-${hospitalId}-${bg}`}
                  type="number"
                  min={0}
                  max={9999}
                  value={currentUnits}
                  onChange={(e) =>
                    setUnitsDraft((prev) => ({
                      ...prev,
                      [bg]: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                    }))
                  }
                />
              </div>

              <div className="blood-stock-actions">
                <button
                  type="button"
                  className="small-action-btn primary"
                  disabled={isBusy}
                  onClick={() => void updateGroup(bg, 'AVAILABLE')}
                >
                  Available
                </button>
                <button
                  type="button"
                  className="small-action-btn danger"
                  disabled={isBusy}
                  onClick={() => void updateGroup(bg, 'OUT_OF_STOCK')}
                >
                  Out of Stock
                </button>
                {entry && (
                  <button
                    type="button"
                    className="small-action-btn"
                    disabled={isBusy}
                    title={`Remove ${bg}`}
                    onClick={() => void removeGroup(bg)}
                  >
                    <FiTrash2 size={12} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
