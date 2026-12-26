import { useState } from 'react'
import { regionName, useTrip, type Item } from './lib/trip'
import type { Op, State } from './lib/state'
import { Icon, Must, Tel, Thumb, join } from './ui'

type RowProps = { i: Item; state: State; send: (op: Op) => void; onClick: () => void; draggable?: boolean }

export function Row({ i, state: { plan, mine }, send, onClick, draggable }: RowProps) {
  const { slotName } = useTrip()
  const at = Object.keys(plan).filter(k => plan[k].includes(i.no)).sort().map(slotName), fav = mine.fav.includes(i.no)
  return <div className={`rw${mine.done.includes(i.no) ? ' done' : ''}`}>
    <button className="item" data-no={i.no} onClick={onClick} draggable={draggable}
      onDragStart={e => { e.dataTransfer.setData('text/plain', String(i.no)); e.dataTransfer.effectAllowed = 'copyMove' }}>
      <Thumb i={i} /><div><b>{i.name}</b><p>{i.memo}</p>
        <span className="m">{join([i.prio === '꼭' && <Must />, regionName(i.region), i.kind, i.hours, i.km !== undefined && `숙소에서 ${i.km}km`, at.length > 0 && <span className="placed">{at.join(', ')}에 배치</span>])}</span>
        {i.check && <span className="ck"><Tel s={i.check} /></span>}{mine.memo[i.no] && <span className="mm">{mine.memo[i.no]}</span>}</div>
    </button>
    <button className={`fav${fav ? ' pop' : ''}`} data-fav={i.no} aria-pressed={fav} aria-label={`${i.name} 찜`} onClick={() => send({ t: 'fav', no: i.no, on: !fav })}><Icon p="heart" n={20} /></button>
  </div>
}

const flat = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, '')

export default function Candidates({ state, send, openItem }: { state: State; send: (op: Op) => void; openItem: (n: number, list: number[]) => void }) {
  const { items, kinds, info: { line, etc, stay } } = useTrip()
  const [region, setRegion] = useState(''), [kind, setKind] = useState(''), [q, setQ] = useState(''), [near, setNear] = useState(false)
  const { mine } = state, query = flat(q)
  const pool = items.filter(i => (!kind || (kind === '찜' ? mine.fav.includes(i.no) : kind === '꼭' ? i.prio === '꼭' : i.kind === kind))
    && (!query || flat([i.name, i.memo, i.src, i.kind, i.region, i.check, mine.memo[i.no] ?? ''].join('|')).includes(query)))
  const list = pool.filter(i => !region || i.region === region)
  // 거리를 모르는 항목은 저장순 그대로 뒤에 둔다
  if (near) list.sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9))
  const stop = (r: string, c = '') => <button key={r} className={c} aria-pressed={region === r} onClick={() => setRegion(r)}><i />{r ? regionName(r) : '전체'}<span>{r ? pool.filter(i => i.region === r).length : pool.length}</span></button>
  return <section className="wrap cand">
    <h2>가고 싶은 곳, 살 것</h2>
    <p className="lead">마음에 드는 것은 하트로 찜해 두세요. 항목을 누르면 영상을 보고, 메모를 남기고, 일정표에 넣을 수 있습니다. PC에서는 칸으로 끌어다 놓아도 됩니다.</p>
    <div className="cols">
      <nav className="line num" aria-label="지역 선택">
        {stop('')}<hr />
        {stop(line[0], 'st a')}{stay && <div className="hotel"><Icon p="bed" n={18} />{stay.label}</div>}
        {line.slice(1).map((r, x) => stop(r, x === line.length - 2 ? 'st z' : 'st'))}<hr />
        {etc.map(r => stop(r))}
      </nav>
      <div>
        <label className="find"><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="이름, 내 메모, 계정으로 찾기" aria-label="항목 검색" autoComplete="off" enterKeyHint="search" /></label>
        <div className="kinds" role="group" aria-label="종류 선택">{['', '찜', '꼭', ...kinds].map(k => <button key={k} data-kind={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
          {k === '' ? '전체' : k === '찜' ? <><Icon p="heart" />찜 {mine.fav.length}</> : k === '꼭' ? '꼭 가야 할 곳' : k}</button>)}
          {items.some(i => i.km !== undefined) && <button aria-pressed={near} onClick={() => setNear(!near)}><Icon p="pin" />숙소에서 가까운 순</button>}</div>
        <div className="list">{list.map(i => <Row key={i.no} i={i} state={state} send={send} onClick={() => openItem(i.no, list.map(x => x.no))} draggable />)}
          {!list.length && <p className="empty">{kind === '찜' && !mine.fav.length ? '아직 찜한 항목이 없습니다. 항목 오른쪽의 하트를 눌러 모아 보세요.' : query ? '찾는 항목이 없습니다. 검색어를 줄이거나 지역·종류를 전체로 바꿔 보세요.' : '이 지역에는 해당하는 항목이 없습니다. 지역이나 종류를 바꿔 보세요.'}</p>}</div>
      </div>
    </div>
  </section>
}
