import { useEffect, useRef, useState } from 'react'
import { api } from '@/api/client'
import type { Tool } from '../registry'

interface Info {
  title: string
  duration: number | null
  thumbnail: string | null
  uploader: string | null
  heights: number[]
  /** 받기 전 예상 용량(바이트) */
  sizes: { video: Record<string, number | null>; audio: number | null }
}

interface Job {
  id: string
  kind: 'video' | 'audio'
  status: 'queued' | 'running' | 'done' | 'error'
  progress: number
  fileName: string | null
  size: number | null
  error: string | null
}

const ALL_HEIGHTS = [144, 240, 360, 480, 720, 1080, 1440, 2160]

const fmtDuration = (s: number | null) => {
  if (s == null) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

const fmtSize = (n: number | null) => (n == null ? '' : n > 1e9 ? `${(n / 1e9).toFixed(2)}GB` : `${(n / 1e6).toFixed(1)}MB`)

/** 예상 용량 라벨 (" · 약 85.0MB"), 모르면 빈 문자열 */
const approx = (n: number | null | undefined) => (n == null ? '' : ` · 약 ${fmtSize(n)}`)

const errMsg = (e: unknown) => (e instanceof Error ? e.message : '문제가 생겼어요')

function YoutubeDownload() {
  const [url, setUrl] = useState('')
  const [info, setInfo] = useState<Info | null>(null)
  const [kind, setKind] = useState<'video' | 'audio'>('video')
  const [height, setHeight] = useState<number | ''>('')
  const [job, setJob] = useState<Job | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function lookup() {
    setError('')
    setInfo(null)
    setJob(null)
    setBusy(true)
    try {
      setInfo(await api.post<Info>('/ad/ytdl/info', { url: url.trim() }))
      setHeight('')
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  function poll(id: string) {
    timer.current = window.setTimeout(async () => {
      try {
        const j = await api.post<Job>('/ad/ytdl/status', { id })
        setJob(j)
        if (j.status === 'queued' || j.status === 'running') poll(id)
        else if (j.status === 'error') setError(j.error ?? '받지 못했어요')
      } catch (e) {
        setError(errMsg(e))
      }
    }, 1000)
  }

  async function start() {
    setError('')
    setBusy(true)
    try {
      const j = await api.post<Job>('/ad/ytdl/start', {
        url: url.trim(),
        kind,
        ...(kind === 'video' && height ? { height } : {}),
      })
      setJob(j)
      poll(j.id)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!job) return
    setError('')
    try {
      const { ticket } = await api.post<{ ticket: string }>('/ad/ytdl/ticket', { id: job.id })
      window.location.href = `/api/ad/ytdl/file/${ticket}`
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const running = job?.status === 'queued' || job?.status === 'running'
  const heights = info && info.heights.length ? info.heights.filter((h) => ALL_HEIGHTS.includes(h)) : ALL_HEIGHTS
  const sizeOf = (h: number) => info?.sizes?.video[String(h)] ?? null
  const topSize = heights.length ? sizeOf(heights[heights.length - 1]) : null

  return (
    <div className="stack">
      <p className="notice">
        본인 영상이나 저작권이 허용된 영상만 받아주세요. 받은 파일은 서버에 1시간만 보관돼요.
      </p>

      <div className="card stack">
        <div className="row">
          <input
            placeholder="유튜브 링크를 붙여넣으세요"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && url.trim() && !busy && lookup()}
          />
          <button onClick={lookup} disabled={busy || !url.trim() || running}>
            조회
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </div>

      {info && (
        <div className="card stack">
          <div className="row top">
            {info.thumbnail && <img className="thumb" src={info.thumbnail} alt="" />}
            <div>
              <strong>{info.title}</strong>
              <p className="muted">
                {[info.uploader, fmtDuration(info.duration)].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>

          <div className="row">
            <label className="radio">
              <input type="radio" checked={kind === 'video'} onChange={() => setKind('video')} /> 영상 (mp4)
            </label>
            <label className="radio">
              <input type="radio" checked={kind === 'audio'} onChange={() => setKind('audio')} /> 음원만 (mp3
              {approx(info.sizes?.audio)})
            </label>
            {kind === 'video' && (
              <select value={height} onChange={(e) => setHeight(e.target.value ? Number(e.target.value) : '')}>
                <option value="">최고 화질{approx(topSize)}</option>
                {heights.map((h) => (
                  <option key={h} value={h}>
                    {h}p 이하{approx(sizeOf(h))}
                  </option>
                ))}
              </select>
            )}
          </div>
          <p className="muted">예상 용량은 추정치예요. 실제 파일은 10~20% 정도 다를 수 있어요.</p>

          <button onClick={start} disabled={busy || running}>
            {running ? '받는 중…' : '받기'}
          </button>

          {job && (
            <div className="stack">
              <div className="bar">
                <div style={{ width: `${job.progress}%` }} />
              </div>
              <p className="muted">
                {job.status === 'queued' && '대기 중…'}
                {job.status === 'running' && `${job.progress}%`}
                {job.status === 'done' && `완료 · ${job.fileName} (${fmtSize(job.size)})`}
              </p>
              {job.status === 'done' && <button onClick={save}>파일 저장</button>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const tool: Tool = {
  id: 'youtube-download',
  title: '유튜브 받기',
  description: '유튜브 링크로 영상(mp4)·음원(mp3) 받기',
  icon: '⬇️',
  component: YoutubeDownload,
}

export default tool
