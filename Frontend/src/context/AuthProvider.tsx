import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import axios from 'axios'
import { api, getApiError } from '../api/client'
import { AuthContext } from './authContext'
import type { AuthContextValue, SignupDetails, User, UserRole } from './authContext'
import { clearAuthToken, getAuthToken, saveAuthToken } from './authStorage'

type DashboardResponse = {
  token: string
  user: User
}

function tokenFromMessage(message?: string): string {
  const token = message?.match(/token(?:\s+no)?\s+([A-Za-z0-9._-]+)/i)?.[1]
  if (!token) {
    throw new Error('The server did not return a login token.')
  }
  return token
}

async function loadDashboard(token: string): Promise<DashboardResponse> {
  const { data } = await api.get<DashboardResponse>('/api/dashboard', {
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!data.token || !data.user) {
    throw new Error('The server returned an incomplete dashboard response.')
  }

  return data
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(() => Boolean(getAuthToken()))
  const [sessionError, setSessionError] = useState('')

  const establishSession = useCallback(async (token: string) => {
    const dashboard = await loadDashboard(token)
    saveAuthToken(dashboard.token)
    setUser(dashboard.user)
  }, [])

  useEffect(() => {
    const savedToken = getAuthToken()
    if (!savedToken) return

    void loadDashboard(savedToken)
      .then((dashboard) => {
        saveAuthToken(dashboard.token)
        setUser(dashboard.user)
      })
      .catch((error: unknown) => {
        if (
          axios.isAxiosError(error) &&
          (error.response?.status === 401 || error.response?.status === 403)
        ) {
          clearAuthToken()
        }
        setSessionError(getApiError(error))
        setUser(null)
      })
      .finally(() => setIsLoading(false))
  }, [])

  const signIn = useCallback(
    async (email: string, password: string, expectedRole?: UserRole) => {
      const { data } = await api.post<{ message?: string }>('/api/login', { email, password })
      const token = tokenFromMessage(data.message)
      const dashboard = await loadDashboard(token)

      if (expectedRole && dashboard.user.role !== expectedRole) {
        clearAuthToken()
        setUser(null)
        const formatRole = (r: string) => {
          if (r === 'user') return 'Patient / User'
          if (r === 'doctor') return 'Doctor'
          if (r === 'driver') return 'Ambulance Driver'
          if (r === 'hospital') return 'Hospital Facility Staff'
          if (r === 'admin') return 'System Administrator'
          return r.toUpperCase()
        }
        throw new Error(
          `Role Mismatch: You selected "${formatRole(expectedRole)}", but this account is registered as "${formatRole(dashboard.user.role)}". Access is restricted to the account's assigned role.`
        )
      }

      saveAuthToken(dashboard.token)
      setUser(dashboard.user)
      setSessionError('')
    },
    [],
  )

  const signUp = useCallback(
    async (details: SignupDetails) => {
      const { data } = await api.post<{ message?: string }>('/api/signup', details)
      await establishSession(tokenFromMessage(data.message))
      setSessionError('')
    },
    [establishSession],
  )

  const signOut = useCallback(() => {
    clearAuthToken()
    setUser(null)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ user, isLoading, sessionError, signIn, signUp, signOut }),
    [user, isLoading, sessionError, signIn, signUp, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
