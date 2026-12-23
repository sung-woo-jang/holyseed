import { Link, NavLink, Outlet, useParams } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import { findTool, TOOLS } from '@/tools/registry'

export default function Shell() {
  const { me, logout } = useAuth()
  const { id = '' } = useParams()
  if (findTool(id)?.full) return <Outlet />
  return (
    <div className="shell">
      <aside className="side">
        <Link to="/" className="brand">
          대시보드
        </Link>
        <nav>
          {TOOLS.map((t) => (
            <NavLink key={t.id} to={`/t/${t.id}`} className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>{t.icon}</span> {t.title}
            </NavLink>
          ))}
        </nav>
        <div className="me">
          <span>{me?.email}</span>
          <button className="link" onClick={logout}>
            로그아웃
          </button>
        </div>
      </aside>
      <main className="content">
        <Outlet />
      </main>
    </div>
  )
}
