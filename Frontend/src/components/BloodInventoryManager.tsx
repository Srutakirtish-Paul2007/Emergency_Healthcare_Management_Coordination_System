import { useState } from 'react'
import { FiAlertCircle, FiCheck, FiDroplet, FiPlus, FiTrash2 } from 'react-icons/fi'
import { api, getApiError } from '../api/client'
import { getAuthToken } from '../context/authStorage'

export const ALL_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const

export type BloodStockStatus = 'AVAILABLE' | 'LIMITED_STOCK' | 'FEW_STOCK_LEFT' | 'EMPTY'

export const BLOOD_STATUS_META: Record<
  BloodStockStatus,
  { label: string; pillClass: string; chipClass: string }
> = {
  AVAILABLE: { label: 'Available', pillClass: 'online', chipClass: 'available' },
  LIMITED_STOCK: { label: 'Limited Stock', pillClass: 'busy', chipClass: 'limited' },
  FEW_STOCK_LEFT: { label: 'Few Stock Left', pillClass: 'busy', chipClass: 'few-left' },
  EMPTY: { label: 'Empty', pillClass: 'offline', chipClass: 'out-of-stock' },
}

export function normalizeBloodStatus(raw?: string): BloodStockStatus {
  const upper = String(raw || 'AVAILABLE').trim().toUpperCase()
  if (upper === 'OUT_OF_STOCK' || upper === 'EMPTY') return 'EMPTY'
  if (upper === 'LIMITED_STOCK') return 'LIMITED_STOCK'
  if (upper === 'FEW_STOCK_LEFT') return 'FEW_STOCK_LEFT'
  return 'AVAILABLE'
}

export type BloodInventoryItem = {
  id?: number
  hospital_id?: number
  blood_group: string
  status: BloodStockStatus | 'OUT_OF_STOCK'
  units_available: number
  price_per_litre?: number
}

export function BloodInventoryManager({
  mode,
  hospitalId,
  hospitalName,
  isBloodBank = false,
  inventory,
  onUpdated,
}: {
  mode: 'admin' | 'hospital'
  hospitalId: number
  hospitalName?: string
  isBloodBank?: boolean
  inventory: BloodInventoryItem[]
  onUpdated: () => void | Promise<void>
}) {
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({})
  const [busyGroup, setBusyGroup] = useState<string | null>(null)
  const [togglingType, setTogglingType] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const invMap = new Map<string, BloodInventoryItem>()
  for (const row of inventory) {
    invMap.set(row.blood_group, row)
  }

  const handleToggleBloodBank = async (nextValue: boolean) => {
    setError('')
    setNotice('')
    setTogglingType(true)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const { data } = await api.patch<{ message?: string }>(
        `/api/blood-banks/hospitals/${hospitalId}/blood-bank-type`,
        { is_blood_bank: nextValue },
        { headers }
      )
      setNotice(data.message || 'Hospital blood bank type updated.')
      await onUpdated()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setTogglingType(false)
    }
  }

  const handleAdminSaveGroup = async (bloodGroup: string) => {
    setError('')
    setNotice('')
    setBusyGroup(bloodGroup)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const existing = invMap.get(bloodGroup)
      const draftPrice = priceDraft[bloodGroup]
      const pricePerLitre =
        draftPrice !== undefined
          ? Math.max(0, Number(draftPrice) || 0)
          : Number(existing?.price_per_litre || 0)

      await api.put(
        `/api/blood-banks/hospitals/${hospitalId}/inventory`,
        {
          items: [
            {
              blood_group: bloodGroup,
              status: existing ? normalizeBloodStatus(existing.status) : 'AVAILABLE',
              units_available: existing?.units_available ?? 1,
              price_per_litre: pricePerLitre,
            },
          ],
        },
        { headers }
      )
      setNotice(`Saved ${bloodGroup} (₹${pricePerLitre}/L) for ${hospitalName || 'hospital'}.`)
      await onUpdated()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setBusyGroup(null)
    }
  }

  const handleAdminRemoveGroup = async (bloodGroup: string) => {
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
      setPriceDraft((prev) => {
        if (!(bloodGroup in prev)) return prev
        const next = { ...prev }
        delete next[bloodGroup]
        return next
      })
      setNotice(`Removed ${bloodGroup} from ${hospitalName || 'hospital'}.`)
      await onUpdated()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setBusyGroup(null)
    }
  }

  const handleHospitalStatusChange = async (bloodGroup: string, nextStatus: BloodStockStatus) => {
    setError('')
    setNotice('')
    setBusyGroup(bloodGroup)
    try {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      await api.patch(
        `/api/blood-banks/hospitals/${hospitalId}/inventory/${encodeURIComponent(bloodGroup)}/status`,
        { status: nextStatus },
        { headers }
      )
      setNotice(`${bloodGroup} stock status changed to ${BLOOD_STATUS_META[nextStatus].label}.`)
      await onUpdated()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setBusyGroup(null)
    }
  }

  const configuredGroups = ALL_BLOOD_GROUPS.filter((bg) => invMap.has(bg))

  return (
    <div className="blood-manager-panel">
      <div className="blood-manager-header">
        <div>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
            <FiDroplet size={16} style={{ color: '#dc2626' }} />
            {mode === 'admin'
              ? `Configure Blood Donation Groups & Price/L${hospitalName ? ` — ${hospitalName}` : ''}`
              : `Update Blood Stock Status${hospitalName ? ` — ${hospitalName}` : ''}`}
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
            {mode === 'admin'
              ? 'Mark whether this hospital is a blood donation centre, then add blood groups and their price per litre (₹ / L).'
              : 'Update live availability status (Available, Limited Stock, Few Stock Left, or Empty) for blood groups assigned by Admin.'}
          </p>
        </div>

        {mode === 'admin' && (
          <label className="check-row" style={{ margin: 0, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(isBloodBank)}
              disabled={togglingType}
              onChange={(e) => void handleToggleBloodBank(e.target.checked)}
            />
            <span>Blood Donating Type Hospital</span>
          </label>
        )}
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

      {mode === 'hospital' && !isBloodBank && configuredGroups.length === 0 ? (
        <p className="no-records-note" style={{ marginTop: 12 }}>
          This hospital is not configured as a Blood Donating Hospital by Admin yet.
        </p>
      ) : mode === 'hospital' && configuredGroups.length === 0 ? (
        <p className="no-records-note" style={{ marginTop: 12 }}>
          Admin has not assigned any blood groups to this hospital yet.
        </p>
      ) : (
        <div className="blood-stock-grid">
          {(mode === 'admin' ? ALL_BLOOD_GROUPS : configuredGroups).map((bg) => {
            const entry = invMap.get(bg)
            const isBusy = busyGroup === bg
            const normalizedStatus = entry ? normalizeBloodStatus(entry.status) : null
            const statusMeta = normalizedStatus ? BLOOD_STATUS_META[normalizedStatus] : null
            const currentPrice =
              priceDraft[bg] !== undefined
                ? priceDraft[bg]
                : entry
                ? String(Number(entry.price_per_litre || 0))
                : '1200'

            return (
              <div
                key={bg}
                className={`blood-stock-card ${
                  normalizedStatus === 'AVAILABLE'
                    ? 'is-available'
                    : normalizedStatus === 'EMPTY'
                    ? 'is-out'
                    : normalizedStatus
                    ? 'is-limited'
                    : ''
                }`}
              >
                <div className="blood-stock-top">
                  <strong className="blood-type-badge">{bg}</strong>
                  <span className={`status-pill ${statusMeta ? statusMeta.pillClass : 'offline'}`}>
                    {statusMeta ? statusMeta.label : 'Not Added'}
                  </span>
                </div>

                {mode === 'admin' ? (
                  <>
                    <div className="blood-units-row">
                      <label htmlFor={`price-${hospitalId}-${bg}`}>Price (₹ / L)</label>
                      <input
                        id={`price-${hospitalId}-${bg}`}
                        type="number"
                        min={0}
                        step="50"
                        value={currentPrice}
                        onChange={(e) =>
                          setPriceDraft((prev) => ({
                            ...prev,
                            [bg]: e.target.value,
                          }))
                        }
                      />
                    </div>

                    <div className="blood-stock-actions">
                      <button
                        type="button"
                        className="small-action-btn primary"
                        disabled={isBusy}
                        onClick={() => void handleAdminSaveGroup(bg)}
                      >
                        <FiPlus size={12} /> {entry ? 'Update Price/L' : 'Add Blood Group'}
                      </button>
                      {entry && (
                        <button
                          type="button"
                          className="small-action-btn danger"
                          disabled={isBusy}
                          title={`Remove ${bg}`}
                          onClick={() => void handleAdminRemoveGroup(bg)}
                        >
                          <FiTrash2 size={12} />
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="blood-units-row">
                      <span>Price per Litre</span>
                      <strong>₹{Number(entry?.price_per_litre || 0).toLocaleString('en-IN')} / L</strong>
                    </div>

                    <div className="blood-stock-actions">
                      {(['AVAILABLE', 'LIMITED_STOCK', 'FEW_STOCK_LEFT', 'EMPTY'] as BloodStockStatus[]).map(
                        (st) => (
                          <button
                            key={st}
                            type="button"
                            className={`small-action-btn ${
                              normalizedStatus === st
                                ? st === 'EMPTY'
                                  ? 'danger'
                                  : st === 'AVAILABLE'
                                  ? 'primary'
                                  : 'amber'
                                : ''
                            }`}
                            disabled={isBusy}
                            onClick={() => void handleHospitalStatusChange(bg, st)}
                          >
                            {BLOOD_STATUS_META[st].label}
                          </button>
                        )
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
