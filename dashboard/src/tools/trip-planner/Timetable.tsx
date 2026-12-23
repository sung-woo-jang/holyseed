import type React from 'react'
import { useState } from 'react'
import { SLOTS, eventsAt, regionName, slotKey, useTrip, type Ev, type Trip } from './lib/trip'
import { MAX, type Op, type State } from './lib/state'
import { Icon, Thumb } from './ui'

type Props = { state: State; today: string; send: (op: Op) => void; openItem: (n: number) => void; openSlot: (k: string) => void; openEvent: (e: Ev) => void }

export const count = ({ items }: Trip, { plan, mine }: State) => {
  const on = new Set(Object.values(plan).flat()), must = items.filter(i => i.prio === '꼭')
  return `${on.size}개 배치, 꼭 가야 할 곳 ${must.length}개 중 ${must.filter(i => on.has(i.no)).length}개${mine.done.length ? `, ${mine.done.length}개 완료` : ''}`
}

function SlotMemo({ k, label, text, editing, edit, send }: { k: string; label: string; text?: string; editing: boolean; edit: (k: string | null) => void; send: Props['send'] }) {
  if (editing) return <div className="sn"><textarea autoFocus defaultValue={text} maxLength={MAX} rows={2} placeholder="준비물, 만날 곳 등" aria-label={`${label} 메모`}
    onFocus={e => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
    onChange={e => send({ t: 'slotMemo', slot: k, text: e.target.value })} onBlur={() => edit(null)} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur() }} /></div>
  return text ? <div className="sn"><button onClick={() => edit(k)} aria-label={`메모 고치기: ${text}`}>{text}</button></div> : null
}

export default function Timetable({ state: { plan, mine, events }, today, send, openItem, openSlot, openEvent }: Props) {
  const { days, byNo, isItem, locked, closed } = useTrip()
  const [over, setOver] = useState<string | null>(null), [editing, edit] = useState<string | null>(null)
  const drop = (k: string) => (e: React.DragEvent) => {
    setOver(null)
    const [a, from] = e.dataTransfer.getData('text/plain').split('|'), no = Number(a)
    if (!isItem(no)) return
    e.preventDefault()
    send({ t: 'place', slot: k, no, ...(from && from !== k ? { from } : {}) })
  }
  return <div className="table num" style={{ '--n': days.length } as React.CSSProperties}>
    <div className="hours" aria-hidden="true"><span />{SLOTS.map(s => <span key={s}>{s}</span>)}</div>
    {days.map((D, d) => <article key={D.iso} id={`d${d + 1}`} className={`day${D.iso === today ? ' today' : ''}`} style={{ '--i': d } as React.CSSProperties}>
      <div className="dh"><b>{D.d}</b><span>{D.w}요일, {d + 1}일차</span></div>
      {SLOTS.map((S, s) => {
        const k = slotKey(d, s), fix = eventsAt(events, d, s), tips = D.tips?.[s], its = plan[k] ?? [], lk = locked(d, s), label = `${D.d} ${S}`
        return <div key={k} data-k={lk ? undefined : k} className={`slot${over === k ? ' over' : ''}`} {...(lk ? {} : {
          onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(k) },
          onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) },
          onDrop: drop(k),
        })}>
          <span className="sl">{S}</span>
          {fix.length > 0 && <ul className="fx">{fix.map(x => <li key={x.id}><button data-ev={x.id} onClick={() => openEvent(x)} title="누르면 고칠 수 있습니다"><time>{x.time}</time><span>{x.title}{x.note && <small>{x.note}</small>}</span></button></li>)}</ul>}
          {tips && <div className="tips">{tips.map(n => <button key={n} onClick={() => openItem(n)}>{byNo(n).name.replace(/ \(.*\)$/, '')} 팁</button>)}</div>}
          {its.map(n => {
            const i = byNo(n), bad = closed(d, n)
            return <div key={n} className={`itw${mine.done.includes(n) ? ' done' : ''}`}>
              <button className={`it${bad ? ' bad' : ''}`} data-no={n} draggable onClick={() => openItem(n)} onDragEnd={() => setOver(null)}
                onDragStart={e => { e.dataTransfer.setData('text/plain', `${n}|${k}`); e.dataTransfer.effectAllowed = 'copyMove' }}>
                <Thumb i={i} /><div><span className="nm">{i.name}</span><small>{bad ? <span className="warn">이날 휴관</span> : regionName(i.region)}</small>{mine.memo[n] && <span className="mm">{mine.memo[n]}</span>}</div>
              </button>
              <button className="rm" onClick={() => send({ t: 'unplace', slot: k, no: n })} aria-label={`${i.name} 빼기`}><Icon p="x" n={12} /></button>
            </div>
          })}
          <SlotMemo k={k} label={label} text={mine.slot[k]} editing={editing === k} edit={edit} send={send} />
          <div className="ft">
            {lk ? !fix.length && <span className="home">귀국 후</span> : <button className="add" onClick={() => openSlot(k)} aria-label={`${label}에 추가`}><Icon p="plus" />{its.length || fix.length ? '추가' : '비어 있음'}</button>}
            {!mine.slot[k] && editing !== k && <button className="pen" onClick={() => edit(k)} aria-label={`${label}에 메모`} title="메모"><Icon p="pen" n={15} /></button>}
          </div>
        </div>
      })}
    </article>)}
  </div>
}
