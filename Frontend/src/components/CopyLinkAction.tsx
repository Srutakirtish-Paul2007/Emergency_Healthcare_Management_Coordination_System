import { useState } from 'react'
import { FiCheck, FiCopy, FiExternalLink } from 'react-icons/fi'

const API_ORIGIN =
  (!import.meta.env.DEV && import.meta.env.VITE_API_URL ? String(import.meta.env.VITE_API_URL).replace(/\/$/, '') : '') ||
  (typeof window !== 'undefined' ? window.location.origin : '')

/**
 * Resolves a stored media URL or data URI into a shareable browser URL.
 * Data URIs (e.g. uploaded prescriptions) use fallbackPath when provided so
 * pasting the copied link into any browser tab renders the file directly.
 */
export function resolveBrowserUrl(rawUrl?: string | null, fallbackApiPath?: string): string {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed) return ''

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed
  }

  if (trimmed.startsWith('/')) {
    return `${API_ORIGIN}${trimmed}`
  }

  if (/^data:/i.test(trimmed) && fallbackApiPath) {
    const normalizedPath = fallbackApiPath.startsWith('/') ? fallbackApiPath : `/${fallbackApiPath}`
    return `${API_ORIGIN}${normalizedPath}`
  }

  return trimmed
}

export function CopyLinkAction({
  url,
  fallbackApiPath,
  label = 'Copy Link',
  showOpen = true,
}: {
  url?: string | null
  fallbackApiPath?: string
  label?: string
  showOpen?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const resolved = resolveBrowserUrl(url, fallbackApiPath)

  if (!resolved) return null

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(resolved)
      } else {
        const input = document.createElement('textarea')
        input.value = resolved
        input.style.position = 'fixed'
        input.style.opacity = '0'
        document.body.appendChild(input)
        input.select()
        document.execCommand('copy')
        document.body.removeChild(input)
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this link:', resolved)
    }
  }

  return (
    <span className="copy-link-actions">
      <button
        type="button"
        className={`button-copy-link ${copied ? 'copied' : ''}`}
        onClick={() => void handleCopy()}
        title={`Copy URL: ${resolved}`}
      >
        {copied ? <FiCheck size={12} /> : <FiCopy size={12} />}
        <span>{copied ? 'Copied!' : label}</span>
      </button>
      {showOpen && (
        <a
          className="button-open-link"
          href={resolved}
          target="_blank"
          rel="noopener noreferrer"
          title="Open in new browser tab"
        >
          <FiExternalLink size={12} />
          <span>Open</span>
        </a>
      )}
    </span>
  )
}
