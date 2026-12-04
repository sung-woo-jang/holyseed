import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/auth/AuthContext'
import LoginPage from '@/auth/LoginPage'
import Shell from '@/layout/Shell'
import { Denied, Home, ToolPage } from '@/layout/pages'

function Gate() {
  const { me, loading, logout } = useAuth()
  if (loading) return <main className="center">불러오는 중…</main>
  if (!me) return <LoginPage />
  if (!me.isOwner) return <Denied onLogout={logout} />
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="t/:id" element={<ToolPage />} />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </BrowserRouter>
  )
}
