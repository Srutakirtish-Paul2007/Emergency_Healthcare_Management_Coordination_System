import { FiArrowRight, FiClipboard, FiHeart, FiShield, FiUserCheck } from 'react-icons/fi'
import { Link } from 'react-router-dom'
import { Brand } from '../components/Brand'

const features = [
  {
    icon: <FiUserCheck size={19} />,
    title: 'Your care profile',
    description: 'Keep essential patient and emergency contact details together in one place.',
  },
  {
    icon: <FiClipboard size={19} />,
    title: 'Simple registration',
    description: 'Add patient information through a clear, guided form when you are ready.',
  },
  {
    icon: <FiShield size={19} />,
    title: 'A more prepared response',
    description: 'Make important details easier to provide when care coordination is needed.',
  },
]

export function LandingPage() {
  return (
    <div className="landing-page">
      <header className="site-header">
        <Brand />
        <nav className="header-links" aria-label="Main navigation">
          <a href="#how-it-helps">How it helps</a>
          <a href="#about">About</a>
        </nav>
        <div className="header-actions">
          <Link className="text-link" to="/login">
            Sign in
          </Link>
          <Link className="button button-small" to="/signup">
            Get started <FiArrowRight size={15} />
          </Link>
        </div>
      </header>

      <main>
        <section className="hero-section" id="about">
          <div className="hero-copy">
            <div className="eyebrow">
              <span className="eyebrow-dot" />
              Care coordination, made thoughtful
            </div>
            <h1>
              Better care
              <br />
              starts with <span>being ready.</span>
            </h1>
            <p>
              A calmer, more connected way to keep important patient and emergency contact
              information close at hand.
            </p>
            <div className="hero-actions">
              <Link className="button" to="/signup">
                Create your account <FiArrowRight size={16} />
              </Link>
              <Link className="button button-secondary" to="/login">
                I already have an account
              </Link>
            </div>
            <div className="trust-row">
              <div className="trust-avatars" aria-hidden="true">
                <span>AM</span>
                <span>JS</span>
                <span>RK</span>
              </div>
              <span>Thoughtful tools for people and care teams</span>
            </div>
          </div>

          <div className="hero-art" aria-label="Care profile preview">
            <div className="art-orbit" />
            <div className="floating-note one">
              <span className="floating-note-icon">
                <FiHeart size={16} />
              </span>
              <span>
                <strong>Care comes first</strong>
                <small>Every detail matters</small>
              </span>
            </div>
            <div className="care-card">
              <div className="care-card-top">
                <span>CARE PROFILE</span>
                <span className="live-label">Ready when you are</span>
              </div>
              <div className="care-card-title">
                <span className="care-icon">
                  <FiHeart size={22} />
                </span>
                <span>
                  <h3>Patient information</h3>
                  <p>A little preparation goes a long way</p>
                </span>
              </div>
              <div className="care-status">
                <span>Your details</span>
                <strong>Easy to update</strong>
              </div>
              <div className="care-row">
                <span>Emergency contact</span>
                <strong>Included in your profile</strong>
              </div>
              <div className="care-row">
                <span>Health details</span>
                <strong>Shared when you choose</strong>
              </div>
            </div>
            <div className="floating-note two">
              <span className="floating-note-icon">
                <FiShield size={16} />
              </span>
              <span>
                <strong>Your information</strong>
                <small>Handled with care</small>
              </span>
            </div>
          </div>
        </section>

        <section className="features-section" id="how-it-helps">
          <div className="section-inner">
            <div className="section-heading">
              <div>
                <div className="eyebrow">Designed around people</div>
                <h2>One small step toward peace of mind.</h2>
              </div>
              <p>
                Start with the essentials. Your account gives you a simple place to manage the
                patient details currently supported.
              </p>
            </div>
            <div className="feature-grid">
              {features.map((feature) => (
                <article className="feature-card" key={feature.title}>
                  <span className="feature-icon">{feature.icon}</span>
                  <h3>{feature.title}</h3>
                  <p>{feature.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <Brand />
        <span>Made for clearer, more connected care.</span>
      </footer>
    </div>
  )
}
