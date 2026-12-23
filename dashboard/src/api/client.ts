// AD 백엔드 호출 클라이언트. 같은 오리진의 /api 로 보낸다(nginx가 8000으로 프록시).
// 규칙: GET/POST만 사용. 응답은 { success, message, data } 형식.

const ACCESS_KEY = 'dash.accessToken'
const REFRESH_KEY = 'dash.refreshToken'

export const tokens = {
  get access() {
    return localStorage.getItem(ACCESS_KEY)
  },
  get refresh() {
    return localStorage.getItem(REFRESH_KEY)
  },
  set(access: string, refresh: string) {
    localStorage.setItem(ACCESS_KEY, access)
    localStorage.setItem(REFRESH_KEY, refresh)
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY)
    localStorage.removeItem(REFRESH_KEY)
  },
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

interface Envelope<T> {
  success: boolean
  message: string
  data: T
}

let refreshing: Promise<boolean> | null = null

/** 다시 로그인해야 하면 false. 연결이나 서버 문제면 오류를 그대로 던져 로그아웃으로 오해하지 않게 한다. */
async function tryRefresh(): Promise<boolean> {
  const refreshToken = tokens.refresh
  if (!refreshToken) return false
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/ad/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      })
      if (res.status >= 500 || res.status === 429) throw new ApiError(`서버에 문제가 있어요 (${res.status})`, res.status)
      if (!res.ok) return false
      const body = (await res.json()) as Envelope<{ accessToken: string; refreshToken: string }>
      tokens.set(body.data.accessToken, body.data.refreshToken)
      return true
    } finally {
      setTimeout(() => (refreshing = null), 0)
    }
  })()
  return refreshing
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (tokens.access) headers.Authorization = `Bearer ${tokens.access}`

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (res.status === 401 && !retried && !path.startsWith('/ad/auth/') && (await tryRefresh())) {
    return request<T>(method, path, body, true)
  }

  const json = (await res.json().catch(() => null)) as (Envelope<T> & { message?: string | string[] }) | null
  if (!res.ok) {
    const msg = Array.isArray(json?.message) ? json?.message.join(', ') : json?.message
    throw new ApiError(msg || `요청에 실패했어요 (${res.status})`, res.status)
  }
  return json!.data
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
}
