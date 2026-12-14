import { useState } from 'react'
import type { FormEvent } from 'react'
import { FiAlertCircle, FiArrowLeft, FiEye, FiEyeOff } from 'react-icons/fi'
import { Link, useNavigate } from 'react-router-dom'
import { getApiError } from '../api/client'
import { Brand } from '../components/Brand'
import { useAuth } from '../hooks/useAuth'
import type { SignupDetails } from '../context/authContext'

const signupRoles: SignupDetails['role'][] = [
  'user',
  'doctor',
  'driver',
  'admin',
  'hospital',
]

export function SignupPage() {
  const { signUp } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<SignupDetails['role'] | ''>('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      if (!role) {
        setError('Please choose an account role.')
        return
      }
      await signUp({ name, role, email, phone_number: phone, password })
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
            Start with the essentials
          </div>
          <h2>Build a more prepared care experience.</h2>
          <p>Create an account, then add patient and emergency contact details at your pace.</p>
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
            <h1>Create your account</h1>
            <p>Just the basics to get your care space ready.</p>
          </div>

          <form className="form-stack" onSubmit={handleSubmit}>
            {error && (
              <div className="form-alert" role="alert">
                <FiAlertCircle size={16} /> {error}
              </div>
            )}
            <div className="field">
              <label htmlFor="name">Your name</label>
              <input
                id="name"
                type="text"
                autoComplete="name"
                placeholder="e.g. Alex Morgan"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={100}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="signup-email">Email address</label>
              <input
                id="signup-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={150}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="phone">Phone number</label>
              <input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+1 (555) 000-0000"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                maxLength={15}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="role">Account role</label>
              <select
                id="role"
                value={role}
                onChange={(event) => {
                  const selectedRole = signupRoles.find((option) => option === event.target.value)
                  setRole(selectedRole || '')
                }}
                required
              >
                <option value="" disabled>
                  Choose your role
                </option>
                {signupRoles.map((option) => (
                  <option key={option} value={option}>
                    {option.charAt(0).toUpperCase() + option.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="signup-password">Password</label>
              <div className="password-field">
                <input
                  id="signup-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Create a password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={8}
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
              {isSubmitting ? 'Creating account...' : 'Create my account'}
            </button>
          </form>

          <p className="auth-switch">
            Already have an account? <Link to="/login">Sign in</Link>
          </p>
        </div>
      </section>
    </main>
  )
}
