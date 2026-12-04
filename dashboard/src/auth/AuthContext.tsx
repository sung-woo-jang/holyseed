import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, tokens } from '@/api/client'

export interface Me {
  id: number
  email: string
  name?: string | null
  isOwner: boolean
}

interface AuthState {
  me: Me | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(Boolean(tokens.access))

  useEffect(() => {
    if (!tokens.access) return
    api
      .get<Me>('/ad/users/me')
      .then(setMe)
      .catch(() => tokens.clear())
      .finally(() => setLoading(false))
  }, [])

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

  const value = useMemo(() => ({ me, loading, login, logout }), [me, loading, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('AuthProvider 안에서만 쓸 수 있어요')
  return ctx
}
