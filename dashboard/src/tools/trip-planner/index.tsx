import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Tool } from '../registry'
import { loadTrip, type Loaded } from './lib/useSync'
import Planner from './Planner'
import './trip.css'

function TripPlanner() {
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setError('')
    loadTrip().then(setData, (e) => setError(e instanceof Error && e.name !== 'TypeError' ? e.message : '서버에 연결되지 않아요'))
  }, [])
  useEffect(load, [load])

  if (data) return <Planner initial={data} />
  return (
    <main className="center">
      {error ? (
        <div className="card login">
          <p>{error}</p>
          <button onClick={load}>다시 시도</button>
          <Link to="/">대시보드로</Link>
        </div>
      ) : (
        '불러오는 중…'
      )}
    </main>
  )
}

const tool: Tool = {
  id: 'trip-planner',
  title: '여행 일정표',
  description: '저장한 게시물을 날짜에 배치하고 메모하기',
  icon: '🧳',
  component: TripPlanner,
  full: true,
}

export default tool
