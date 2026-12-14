import { FiActivity } from 'react-icons/fi'
import { Link } from 'react-router-dom'

export function Brand() {
  return (
    <Link className="brand" to="/" aria-label="Carebridge home">
      <span className="brand-mark">
        <FiActivity size={21} strokeWidth={2.5} />
      </span>
      <span>carebridge</span>
    </Link>
  )
}
