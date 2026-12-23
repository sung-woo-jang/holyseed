import { Link, useParams } from 'react-router-dom'
import { findTool, TOOLS } from '@/tools/registry'

export function Home() {
  return (
    <>
      <h1>도구</h1>
      <div className="grid">
        {TOOLS.map((t) => (
          <Link key={t.id} to={`/t/${t.id}`} className="card tool">
            <span className="ico">{t.icon}</span>
            <strong>{t.title}</strong>
            <small>{t.description}</small>
          </Link>
        ))}
      </div>
    </>
  )
}

export function ToolPage() {
  const { id = '' } = useParams()
  const tool = findTool(id)
  if (!tool) return <p>없는 도구예요.</p>
  const Component = tool.component
  if (tool.full) return <Component />
  return (
    <>
      <h1>
        {tool.icon} {tool.title}
      </h1>
      <Component />
    </>
  )
}

export function Denied({ onLogout }: { onLogout: () => void }) {
  return (
    <main className="center">
      <div className="card login">
        <h1>접근할 수 없어요</h1>
        <p>이 대시보드는 소유자 계정만 쓸 수 있어요.</p>
        <button onClick={onLogout}>로그아웃</button>
      </div>
    </main>
  )
}
