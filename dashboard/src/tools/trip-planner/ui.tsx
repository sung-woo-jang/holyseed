import type { ReactNode } from 'react'
import { useTrip, type Item } from './lib/trip'

export const PATH = {
  plus: 'M8 3v10M3 8h10', x: 'M4 4l8 8M12 4l-8 8', check: 'M3 8.5l3.2 3L13 4.5',
  pen: 'M10.5 3.2l2.3 2.3L6 12.3l-3 .7.7-3zM9 4.7L11.3 7',
  heart: 'M8 13.4S2.2 10 2.2 6.1A3 3 0 0 1 8 4.8a3 3 0 0 1 5.8 1.3C13.8 10 8 13.4 8 13.4z',
  bed: 'M2 13V4M2 11h12M14 13V9a2 2 0 0 0-2-2H7v4M4.5 8.2v.1', next: 'M6 3l5 5-5 5',
  pin: 'M8 14s4.6-4.3 4.6-7.6a4.6 4.6 0 0 0-9.2 0C3.4 9.7 8 14 8 14zM8 8.1V6.3',
}
export const Icon = ({ p, n = 14 }: { p: keyof typeof PATH; n?: number }) =>
  <svg width={n} height={n} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATH[p]} /></svg>

export const Thumb = ({ i }: { i: Item }) => {
  const { media } = useTrip()
  return i.videos.length || i.pics.length
    ? <span className="th" aria-hidden="true"><img src={media(i.no, 'thumb', i.cover)} alt="" loading="lazy" draggable={false} /></span> : null
}

/** 전화번호: 목록에서는 줄바꿈만 막고, 상세에서는 눌러서 걸 수 있게 */
export const Tel = ({ s, link }: { s: string; link?: boolean }) => {
  const { info } = useTrip()
  return <>{s.split(/(0\d-\d{4}-\d{4})/).map((m, x): ReactNode =>
  x % 2 === 0 ? m : link ? <a key={x} className="tel" href={`tel:${info.dial ? `+${info.dial}${m.slice(1)}` : m}`}>{m}</a> : <span key={x} className="tel">{m}</span>)}</>
}

export const join = (a: ReactNode[]) => a.filter(Boolean).map((x, k) => <span key={k}>{k > 0 && ' / '}{x}</span>)
export const Must = () => <span className="must">꼭</span>
export const Head = ({ title, close }: { title: string; close: () => void }) =>
  <div className="dhd"><h3 id="dt">{title}</h3><button className="x" onClick={close} aria-label="닫기"><Icon p="x" n={18} /></button></div>
