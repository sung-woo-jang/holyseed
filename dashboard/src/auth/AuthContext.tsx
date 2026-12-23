import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, ApiError, tokens } from '@/api/client'

export interface Me {
  id: number
  email: string
  name?: string | null
  isOwner: boolean
}

interface AuthState {
  me: Me | null
  loading: boolean
  /** 로그인은 돼 있지만 서버에 연결하지 못한 상태 */
  offline: boolean
  retry: () => void
  login: (email: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(Boolean(tokens.access))

  const [offline, setOffline] = useState(false)

  const retry = useCallback(() => {
    if (!tokens.access) return
    setLoading(true)
    setOffline(false)
    api
      .get<Me>('/ad/users/me')
      .then(setMe)
      .catch((e) => {
        // 연결이 잠깐 끊긴 것만으로 로그아웃되지 않게 한다
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) tokens.clear()
        else setOffline(true)
      })
      .finally(() => setLoading(false))
  }, [])
  useEffect(retry, [retry])

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.post<{ accessToken: string; refreshToken: string; user: Me }>('/ad/auth/login', {
      email,
      password,
    })
    tokens.set(res.accessToken, res.refreshToken)
    setMe(res.user)
  }, [])

  const logout = useCallback(() => {
    tokens.clear()
    setMe(null)
  }, [])

  const value = useMemo(() => ({ me, loading, offline, retry, login, logout }), [me, loading, offline, retry, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('AuthProvider 안에서만 쓸 수 있어요')
  return ctx
}
