const TOKEN_KEY = 'emergency-care-token'

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY)
}

export function saveAuthToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearAuthToken() {
  localStorage.removeItem(TOKEN_KEY)
}
