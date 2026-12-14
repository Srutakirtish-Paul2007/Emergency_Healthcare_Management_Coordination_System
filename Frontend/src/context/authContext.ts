import { createContext } from 'react'

export type UserRole =
  | 'user'
  | 'patient'
  | 'doctor'
  | 'driver'
  | 'ambulance_driver'
  | 'admin'
  | 'hospital'
  | 'hospital_admin'
  | 'ipd_desk'

export type User = {
  id: number
  name: string
  role: UserRole
}

export type SignupDetails = {
  name: string
  email: string
  phone_number: string
  password: string
  role: UserRole
}

export type AuthContextValue = {
  user: User | null
  isLoading: boolean
  sessionError: string
  signIn: (email: string, password: string, expectedRole?: UserRole) => Promise<void>
  signUp: (details: SignupDetails) => Promise<void>
  signOut: () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)
