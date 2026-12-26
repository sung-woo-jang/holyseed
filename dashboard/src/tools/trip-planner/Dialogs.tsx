import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent, type ReactNode, type TouchEvent } from 'react'
import { SLOTS, SLOT_TIME, parseSlot, slotKey, useTrip, type Ev } from './lib/trip'
import { MAX, NOTE_MAX, TITLE_MAX, clean, type Op, type State } from './lib/state'
import { Row } from './Candidates'
import { Head, Icon, Must, Tel, join } from './ui'

type Base = { state: State; send: (op: Op) => void; say: (t: string) => void; close: () => void }

export function Modal({ children, close, className }: { children: ReactNode; close: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return <dialog id="dlg" ref={ref} className={className} aria-labelledby="dt" onCancel={e => { if (e.target === ref.current) { e.preventDefault(); close() } }} onClick={e => { if (e.target === ref.current) close() }}><div className="dlg">{children}</div></dialog>
}

function Media({ label, children }: { label: string; children: (fail: () => void) => ReactNode }) {
  const [bad, setBad] = useState(false)
  return bad ? <p>{label} 파일을 찾을 수 없습니다. 위의 인스타그램 링크로 보세요.</p> : children(() => setBad(true))
}

/** 항목 상세. list(열 때 목록에 보이던 순서)가 있으면 좌우 키·밀기로 앞뒤 항목을 본다. */
export function ItemDialog({ n, list = [], go, ...base }: Base & { n: number; list?: number[]; go: (n: number) => void }) {
  const { byNo } = useTrip()
  const from = useRef<[number, number] | null>(null), [dir, setDir] = useState(0)
  const at = list.indexOf(n)
  const move = (s: number) => { const to = at < 0 ? undefined : list[at + s]; if (to !== undefined) { setDir(s); go(to) } }
  const start = (e: TouchEvent) => {
    from.current = null
    const el = e.target as Element, { clientX: x, clientY: y } = e.touches[0]
    if (e.touches.length > 1 || (visualViewport?.scale ?? 1) > 1.05 || el.closest('textarea:focus,#pv,#map')) return
    // 화면 가장자리는 브라우저의 뒤로 가기, 영상 아래쪽은 재생 막대가 쓴다
    if (x < 24 || x > innerWidth - 24 || (el.closest('video') && y > el.getBoundingClientRect().bottom - 72)) return
    from.current = [x, y]
  }
  const end = (e: TouchEvent) => {
    const f = from.current; from.current = null
    if (!f) return
    const dx = e.changedTouches[0].clientX - f[0], dy = e.changedTouches[0].clientY - f[1]
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) move(dx < 0 ? 1 : -1)
  }
  // 넘기면 초점이 사라질 수 있어 대화상자가 아니라 창에서 받는다
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const s = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      if (s && !document.querySelector('.trip textarea:focus,#pv,#map')) { e.preventDefault(); move(s) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  return <Modal close={base.close} className="full">
    <Head title={byNo(n).name} close={base.close} />
    <div key={n} className="ib" style={{ '--from': `${dir * 28}px` } as CSSProperties} onTouchStart={start} onTouchEnd={end} onTouchCancel={() => { from.current = null }}><ItemBody n={n} {...base} /></div>
  </Modal>
}

function ItemBody({ n, state: { plan, mine }, send, say }: Base & { n: number }) {
  const { days, byNo, closed, locked, media, info: { stay } } = useTrip()
  const [photo, setPhoto] = useState<number | null>(null), [map, setMap] = useState(false)
  const i = byNo(n), ac = i.src.split(',').map(s => s.trim()), fav = mine.fav.includes(n), done = mine.done.includes(n)
  const pick = (d: number, k: string, on: boolean) => {
    send(on ? { t: 'unplace', slot: k, no: n } : { t: 'place', slot: k, no: n })
    if (!on && closed(d, n)) say('이날은 휴관이라 갈 수 없습니다')
  }
  return <>
    <div className="tools">
      <button className="btn" data-fav={n} aria-pressed={fav} onClick={() => send({ t: 'fav', no: n, on: !fav })}><Icon p="heart" n={17} />찜</button>
      <button className="btn" data-done={n} aria-pressed={done} onClick={() => send({ t: 'done', no: n, on: !done })}><Icon p="check" n={16} />완료</button>
      {stay && i.place && <button className="btn" onClick={() => setMap(true)}><Icon p="pin" n={16} />숙소에서 거리</button>}
    </div>
    <div><p className="meta">{join([i.prio === '꼭' && <Must />, i.region, i.kind, i.hours, i.budget])}</p>
    <p>{i.memo}</p>{i.check && <p className="note"><Tel s={i.check} link /></p>}</div>
    <div><label className="lb" htmlFor="mt">내 메모</label>
    <textarea className="memo" id="mt" defaultValue={mine.memo[n]} maxLength={MAX} rows={2} placeholder="먹고 싶은 메뉴, 살 개수, 예약 시간 등" onChange={e => send({ t: 'memo', no: n, text: e.target.value })} /></div>
    <div><p className="sub">일정표에 넣을 칸</p>
    <div className="pick num"><span />{days.map(D => <span className="c" key={D.d}>{D.d}</span>)}
      {SLOTS.flatMap((S, s) => [<span key={S}>{S}</span>, ...days.map((D, d) => {
        const k = slotKey(d, s), on = !!plan[k]?.includes(n)
        return <button key={k} data-p={k} disabled={locked(d, s)} aria-pressed={on} aria-label={`${D.d} ${S}`} onClick={() => pick(d, k, on)}><Icon p="check" n={16} /></button>
      })])}</div></div>
    <div className="lk">{i.links.map((l, x) => { const a = ac[x] || ac[0]; return <a key={l} href={l} target="_blank" rel="noopener noreferrer">인스타그램 {/^[\w.]+$/.test(a) ? '@' : ''}{a}</a> })}</div>
    {i.videos.length + i.pics.length > 0 && <div className="media">
      {i.videos.map((v, x) => <Media key={v} label="영상">{fail => <video controls playsInline preload="metadata" src={media(n, 'video', x)} onError={fail} />}</Media>)}
      {i.pics.map((p, x) => <Media key={p} label="사진">{fail => <button onClick={() => setPhoto(x)} aria-label={`${x + 1}번째 사진 크게 보기`}><img loading="lazy" src={media(n, 'photo', x)} alt={`${i.name} ${x + 1}번째 사진`} onError={fail} /></button>}</Media>)}
    </div>}
    {photo !== null && <Photos n={n} first={photo} close={() => setPhoto(null)} />}
    {map && stay && i.place && <RouteMap name={i.name} from={stay.place ?? stay.name} to={i.place} close={() => setMap(false)} />}
  </>
}

const MODES = [['w', 'walking', '도보'], ['r', 'transit', '대중교통']] as const

/** 숙소에서 가는 길. 열쇠가 필요 없는 구글맵 끼워 넣기 주소를 써서 거리와 시간은 지도 안에 나온다. */
function RouteMap({ name, from, to, close }: { name: string; from: string; to: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), [m, setM] = useState(0)
  const [flag, travelmode] = MODES[m]
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return <dialog id="map" ref={ref} aria-label={`숙소에서 ${name}까지`} onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }} onClick={e => { e.stopPropagation(); if (e.target === ref.current) close() }}>
    <div className="mp">
      <div className="dhd"><h3>숙소에서 {name}까지</h3><button className="x" onClick={close} aria-label="닫기"><Icon p="x" n={18} /></button></div>
      <div className="kinds" role="group" aria-label="이동 방법">{MODES.map(([k, , t], x) => <button key={k} aria-pressed={m === x} onClick={() => setM(x)}>{t}</button>)}
        <a href={`https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', origin: from, destination: to, travelmode })}`} target="_blank" rel="noopener noreferrer">구글맵에서 열기</a></div>
      <div className="gm"><iframe key={flag} title={`숙소에서 ${name}까지 가는 길`} src={`https://maps.google.com/maps?${new URLSearchParams({ saddr: from, daddr: to, dirflg: flag, hl: 'ko', output: 'embed' })}`} /></div>
    </div>
  </dialog>
}

/** 사진 크게 보기: 좌우 키·버튼·밀기로 넘기고, 누르면 확대 */
function Photos({ n, first, close }: { n: number; first: number; close: () => void }) {
  const { byNo, media } = useTrip()
  const ref = useRef<HTMLDialogElement>(null), box = useRef<HTMLDivElement>(null), sx = useRef<number | null>(null)
  const [at, setAt] = useState(first), [zoom, setZoom] = useState<[number, number] | null>(null)
  const i = byNo(n), len = i.pics.length
  const go = (s: number) => { setZoom(null); setAt(a => (a + s + len) % len) }
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  useEffect(() => { const b = box.current!; if (zoom) b.scrollTo(zoom[0] * b.scrollWidth - b.clientWidth / 2, zoom[1] * b.scrollHeight - b.clientHeight / 2); else b.scrollTo(0, 0) }, [zoom, at])
  return <dialog id="pv" ref={ref} aria-label="사진 크게 보기" onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }} onClick={e => e.stopPropagation()}
    onKeyDown={e => { const s = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (s && !zoom) { e.preventDefault(); go(s) } }}>
    <div className="pvh"><p className="num" aria-live="polite">{i.name}  {at + 1} / {len}</p>
      {len > 1 && <><button className="flip" onClick={() => go(-1)} aria-label="이전 사진"><Icon p="next" n={18} /></button><button onClick={() => go(1)} aria-label="다음 사진"><Icon p="next" n={18} /></button></>}
      <button onClick={close} aria-label="닫기"><Icon p="x" n={18} /></button></div>
    <div className={`pvs${zoom ? ' zoom' : ''}`} ref={box}
      onTouchStart={e => { sx.current = e.touches.length === 1 && !zoom ? e.touches[0].clientX : null }}
      onTouchEnd={e => { const x = sx.current; sx.current = null; if (x === null || (visualViewport?.scale ?? 1) > 1.05) return; const dx = e.changedTouches[0].clientX - x; if (Math.abs(dx) > 50 && len > 1) go(dx < 0 ? 1 : -1) }}>
      <img src={media(n, 'photo', at)} alt={`${at + 1}번째 사진`} onClick={e => { const t = e.currentTarget, { offsetX: x, offsetY: y } = e.nativeEvent; setZoom(z => z ? null : [x / t.clientWidth, y / t.clientHeight]) }} />
    </div>
  </dialog>
}

export function SlotDialog({ k, state, send, say, close, addEvent }: Base & { k: string; addEvent: (e: Ev) => void }) {
  const { items, slotName } = useTrip()
  return <Modal close={close}><Head title={`${slotName(k)}에 추가`} close={close} />
    <div className="tools"><button className="btn" onClick={() => { const [day, s] = parseSlot(k); addEvent(newEvent(day, SLOT_TIME[s])) }}><Icon p="plus" />시각이 있는 일정 직접 입력</button></div>
    {items.filter(i => !state.plan[k]?.includes(i.no)).map(i => <Row key={i.no} i={i} state={state} send={send} onClick={() => { send({ t: 'place', slot: k, no: i.no }); close(); say(`${i.name} 추가했습니다`) }} />)}
  </Modal>
}

export const newEvent = (day = 0, time = ''): Ev => ({ id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), day, time, title: '', note: '' })

export function EventDialog({ ev, state, send, say, close }: Base & { ev: Ev }) {
  const { days } = useTrip()
  const exists = state.events.some(e => e.id === ev.id)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget), v = (k: string) => String(f.get(k) ?? '').trim()
    if (!v('title')) return say('일정 이름을 적어 주세요')
    send({ t: 'event', ev: { id: ev.id, day: Number(v('day')), time: v('time').slice(0, 5), title: v('title'), note: v('note') } })
    close(); say(exists ? '일정을 고쳤습니다' : '일정을 추가했습니다')
  }
  const remove = () => { if (confirm(`'${ev.title}' 일정을 지울까요?`)) { send({ t: 'unevent', id: ev.id }); close(); say('일정을 지웠습니다') } }
  return <Modal close={close}><Head title={exists ? '일정 고치기' : '일정 추가'} close={close} />
    <form className="ev" onSubmit={submit}>
      <div className="two"><label>날짜<select name="day" defaultValue={ev.day}>{days.map((D, d) => <option key={D.d} value={d}>{D.d} ({D.w})</option>)}</select></label>
        <label>시각<input type="time" name="time" required defaultValue={ev.time} /></label></div>
      <label>일정<input name="title" required maxLength={TITLE_MAX} defaultValue={ev.title} placeholder="예: 식당 예약" autoComplete="off" /></label>
      <label>설명<input name="note" maxLength={NOTE_MAX} defaultValue={ev.note} placeholder="없으면 비워 두세요" autoComplete="off" /></label>
      <div className="tools"><button className="btn pri" type="submit">저장</button>{exists && <button className="btn" type="button" onClick={remove}>지우기</button>}</div>
    </form></Modal>
}

export function BackupDialog({ state, send, say, close, today }: Base & { today: string }) {
  const trip = useTrip()
  const file = useRef<HTMLInputElement>(null)
  const save = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'trip-plan', ...state }, null, 1)], { type: 'application/json' }))
    a.download = `여행일정_백업_${today}.json`; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    say('백업 파일을 저장했습니다')
  }
  const load = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    let o: { app?: string } | null = null
    try { o = JSON.parse(await f.text()) } catch {}
    if (!/^[a-z]+-plan$/.test(String(o?.app))) return say('이 일정표의 백업 파일이 아닙니다')
    if (!confirm('지금 있는 일정, 찜, 메모를 백업 파일의 내용으로 바꿀까요?')) return
    send({ t: 'restore', state: clean(trip, o, state.events) }); close(); say('백업을 불러왔습니다')
  }
  return <Modal close={close}><Head title="백업" close={close} /><div className="bk">
    <p className="meta">일정, 찜, 완료, 메모는 서버에 저장되어 모든 기기에서 같게 보입니다. 예전 일정표에서 저장한 백업 파일도 여기서 불러올 수 있습니다.</p>
    <div className="tools"><button className="btn pri" onClick={save}>파일로 저장</button><button className="btn" onClick={() => file.current!.click()}>불러오기</button></div>
    <input type="file" ref={file} accept=".json,application/json" aria-label="백업 파일" onChange={load} /></div></Modal>
}

export function CopyDialog({ text, close }: { text: string; close: () => void }) {
  return <Modal close={close}><Head title="일정 복사" close={close} /><p className="meta">아래 글을 길게 눌러 복사하세요.</p><textarea readOnly value={text} onFocus={e => e.target.select()} /></Modal>
}
