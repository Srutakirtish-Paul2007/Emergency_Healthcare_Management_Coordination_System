import axios from 'axios'

export const api = axios.create({
  baseURL: import.meta.env.DEV ? '' : import.meta.env.VITE_API_URL || '',
  headers: { 'Content-Type': 'application/json' },
})

export function getApiError(error: unknown): string {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || error.message || 'Unable to reach the service.'
  }

  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}
