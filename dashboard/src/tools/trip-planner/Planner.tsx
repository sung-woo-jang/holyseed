import type React from 'react'
import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { SLOTS, TripContext, eventsAt, slotKey, useTrip, type Ev, type Trip } from './lib/trip'
import type { State } from './lib/state'
import { useSync, type Loaded } from './lib/useSync'
import Candidates from './Candidates'
import { BackupDialog, CopyDialog, EventDialog, ItemDialog, newEvent, SlotDialog } from './Dialogs'
import Timetable, { count } from './Timetable'

type Open = { t: 'item'; n: number; list?: number[] } | { t: 'slot'; k: string } | { t: 'event'; ev: Ev } | { t: 'backup' } | { t: 'copy'; text: string } | null

const line = (s: string) => s.replace(/\s*\n\s*/g, ', ')
const toText = ({ days, byNo, locked }: Trip, { plan, mine, events }: State) => days.map((D, d) => `${d + 1}일차 ${D.d} (${D.w})\n` + SLOTS.map((S, s) => {
  const k = slotKey(d, s), a = [...eventsAt(events, d, s).map(x => `${x.time} ${x.title}`), ...(plan[k] ?? []).map(n => `[${n}] ${byNo(n).name}${mine.memo[n] ? ` (${line(mine.memo[n])})` : ''}`)]
  return `- ${S}: ${a.join(', ') || (locked(d, s) ? '귀국 후' : '비어 있음')}${mine.slot[k] ? `\n  메모: ${line(mine.slot[k])}` : ''}`
}).join('\n')).join('\n\n')

/** 항공편: 일정표의 출발·도착 일정에서 시각과 편명을 읽는다. 둘 중 하나라도 지우면 숨긴다. */
function Flight({ events, id, from, to }: { events: Ev[]; id: string; from: string; to: string }) {
  const { days } = useTrip()
  const a = events.find(e => e.id === `${id}-dep`), b = events.find(e => e.id === `${id}-arr`)
  if (!a || !b) return null
  return <div className="flight"><div className="port"><b>{a.time}</b><span>{from}</span></div><div className="track" /><div className="port"><b>{b.time}</b><span>{to}</span></div>
    <div className="fno">{a.note.match(/[A-Z]{2}\s?\d{2,4}/)?.[0]}<br />{days[a.day].d} {days[a.day].w}</div></div>
}

export default function Planner({ initial }: { initial: Loaded }) {
  const msg = useRef<HTMLDivElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // 대화상자보다 위에 보이도록 popover로 띄운다
  const say = useCallback((t: string) => {
    const m = msg.current!
    m.textContent = t
    if (m.showPopover) { try { m.hidePopover() } catch {} m.showPopover() }
    m.classList.add('on'); clearTimeout(timer.current); timer.current = setTimeout(() => m.classList.remove('on'), 2600)
  }, [])
  const { trip, state, send, offline } = useSync(initial, useCallback(() => say('저장하지 못한 변경이 있어 서버 내용으로 되돌렸습니다'), [say]))
  const [open, setOpen] = useState<Open>(null)
  const close = useCallback(() => setOpen(null), []), openItem = useCallback((n: number, list?: number[]) => setOpen({ t: 'item', n, list }), [])
  const base = { state, send, say, close }

  const copy = async () => {
    const text = toText(trip, state)
    try { await navigator.clipboard.writeText(text); say('일정을 복사했습니다') } catch { setOpen({ t: 'copy', text }) }
  }
  const reset = () => {
    if (!Object.values(state.plan).some(a => a.length)) return say('배치한 항목이 없습니다')
    if (confirm('직접 배치한 항목을 모두 뺄까요? 시각이 있는 일정과 찜, 메모는 그대로 남습니다.')) send({ t: 'clear' })
  }
  const openEvent = (ev: Ev) => setOpen({ t: 'event', ev })
  const { info, days } = trip
  // 한국과 일본은 시간대가 같다
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())
  const left = Math.round((Date.parse(days[0].iso) - Date.parse(today)) / 864e5)
  const dday = left > 0 ? `출발까지 ${left}일` : left > -days.length ? `${1 - left}일차` : ''
  return <TripContext.Provider value={trip}><div className="trip">
    <header className="wrap top"><div>
      <Link className="back" to="/">← 대시보드</Link>
      <p className="when num">{info.period} <span className="dday">{dday}</span></p>
      <h1>{info.title}</h1>
      {info.stay && <p className="stay"><b>{info.stay.name}</b><br />{info.stay.note}</p>}
    </div>
    <div className="num">{info.flights?.map(f => <Flight key={f.id} events={state.events} {...f} />)}</div></header>
    <main>
    <section className="wrap">
      <div className="hd"><h2>일정표<span className="count num">{count(trip, state)}</span></h2>
        <div className="acts"><button className="btn" onClick={() => openEvent(newEvent())}>일정 추가</button><button className="btn" onClick={copy}>일정 복사</button><button className="btn" onClick={() => setOpen({ t: 'backup' })}>백업</button><button className="btn" onClick={reset}>비우기</button></div></div>
      {offline && <p className="offline" role="status">{offline === 'login' ? '로그인이 풀렸습니다. 바꾼 내용은 이 기기에 있습니다. 새로고침해서 다시 로그인하면 저장합니다.' : '서버에 연결되지 않습니다. 바꾼 내용은 이 기기에 두었다가 연결되면 저장합니다.'}</p>}
      <nav className="jump num" style={{ '--n': days.length } as React.CSSProperties} aria-label="날짜로 이동">{days.map((D, d) => <a key={D.iso} href={`#d${d + 1}`} className={D.iso === today ? 'today' : ''}>{D.d}<small>{D.w}</small></a>)}</nav>
      <Timetable state={state} today={today} send={send} openItem={openItem} openSlot={k => setOpen({ t: 'slot', k })} openEvent={openEvent} />
    </section>
    <Candidates state={state} send={send} openItem={openItem} />
    {open?.t === 'item' && <ItemDialog n={open.n} list={open.list} go={n => openItem(n, open.list)} {...base} />}
    {open?.t === 'slot' && <SlotDialog k={open.k} {...base} addEvent={openEvent} />}
    {open?.t === 'event' && <EventDialog key={open.ev.id} ev={open.ev} {...base} />}
    {open?.t === 'backup' && <BackupDialog {...base} today={today} />}
    {open?.t === 'copy' && <CopyDialog text={open.text} close={close} />}
    <div id="msg" ref={msg} role="status" popover="manual" />
    </main>
  </div></TripContext.Provider>
}
