import { useState } from 'react'
import type { FormEvent } from 'react'
import { FiAlertCircle, FiArrowLeft, FiEye, FiEyeOff } from 'react-icons/fi'
import { Link, useNavigate } from 'react-router-dom'
import { getApiError } from '../api/client'
import { Brand } from '../components/Brand'
import { useAuth } from '../hooks/useAuth'
import type { UserRole } from '../context/authContext'

export function LoginPage() {
  const { signIn, sessionError } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<UserRole | ''>('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!role) {
      setError('Please select your account role before signing in.')
      return
    }
    setIsSubmitting(true)
    try {
      await signIn(email, password, role)
      navigate('/dashboard', { replace: true })
    } catch (submitError) {
      setError(getApiError(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-page">
      <aside className="auth-aside">
        <Brand />
        <div className="aside-message">
          <div className="eyebrow">
            <span className="eyebrow-dot" />
            A little more peace of mind
          </div>
          <h2>Care feels better when you’re prepared.</h2>
          <p>Sign in to manage your account and the patient details you’ve chosen to keep here.</p>
        </div>
        <span className="aside-footnote">Carebridge · Connected care, made simple</span>
      </aside>

      <section className="auth-main">
        <div className="auth-form-wrap">
          <div className="mobile-brand">
            <Brand />
          </div>
          <Link className="text-link" to="/" style={{ display: 'inline-flex', gap: 7, marginBottom: 22 }}>
            <FiArrowLeft size={15} /> Back to home
          </Link>
          <div className="auth-intro">
            <h1>Welcome back</h1>
            <p>Enter your details to securely access your account.</p>
          </div>

          <form className="form-stack" onSubmit={handleSubmit}>
            {sessionError && (
              <div className="form-alert" role="alert">
                <FiAlertCircle size={16} /> {sessionError}
              </div>
            )}
            {error && (
              <div className="form-alert" role="alert">
                <FiAlertCircle size={16} /> {error}
              </div>
            )}
            <div className="field">
              <label htmlFor="login-role" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Account role</span>
                <span style={{ fontSize: 11.5, color: 'var(--muted)', fontWeight: 500 }}>
                  Role-verified access
                </span>
              </label>
              <select
                id="login-role"
                value={role}
                onChange={(event) => setRole(event.target.value as UserRole)}
                required
              >
                <option value="" disabled>
                  Choose your role to sign in...
                </option>
                <option value="user">Patient / General User</option>
                <option value="doctor">Doctor / Medical Staff</option>
                <option value="driver">Ambulance Fleet Driver</option>
                <option value="hospital">Hospital Facility Staff</option>
                <option value="admin">System Administrator</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <div className="password-field">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <button
                  className="password-toggle"
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? <FiEyeOff size={17} /> : <FiEye size={17} />}
                </button>
              </div>
            </div>
            <button className="button form-submit" type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Signing in...' : 'Sign in to your account'}
            </button>
          </form>

          <p className="auth-switch">
            New to Carebridge? <Link to="/signup">Create an account</Link>
          </p>
        </div>
      </section>
    </main>
  )
}
