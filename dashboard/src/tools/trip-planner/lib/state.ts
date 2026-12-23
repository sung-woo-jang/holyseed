// 여행 일정표의 상태 규칙. 백엔드 ad/modules/trip/trip-state.ts 와 같은 규칙을 쓰므로 함께 고친다.
import type { Ev, Trip } from './trip'

export const MAX = 500
export type Plan = Record<string, number[]>
export type Mine = { fav: number[]; done: number[]; memo: Record<number, string>; slot: Record<string, string> }
export type State = { plan: Plan; mine: Mine; events: Ev[] }
export type Op =
  | { t: 'place'; slot: string; no: number; from?: string }
  | { t: 'unplace'; slot: string; no: number }
  | { t: 'clear' }
  | { t: 'fav' | 'done'; no: number; on: boolean }
  | { t: 'memo'; no: number; text: string }
  | { t: 'slotMemo'; slot: string; text: string }
  | { t: 'event'; ev: Ev }
  | { t: 'unevent'; id: string }
  | { t: 'restore'; state: Omit<State, 'events'> & { events?: Ev[] } }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {})
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.slice(0, MAX) : '')

export const TITLE_MAX = 60, NOTE_MAX = 200
const isEvent = (trip: Trip) => (v: unknown): v is Ev => {
  const e = obj(v)
  return typeof e.id === 'string' && /^[\w-]{1,40}$/.test(e.id) && Number.isInteger(e.day) && !!trip.days[e.day as number]
    && typeof e.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time)
    && typeof e.title === 'string' && !!e.title.trim() && e.title.length <= TITLE_MAX && typeof e.note === 'string' && e.note.length <= NOTE_MAX
}

/** 옛 백업에는 events가 없다. 그때는 지금 일정(keep)을 그대로 둔다. */
export function clean(trip: Trip, input: unknown, keep: Ev[] = []): State {
  const { canPlace, isItem, isSlot } = trip
  const nums = (v: unknown) => [...new Set(Array.isArray(v) ? v : [])].filter(isItem)
  const o = obj(input), mine = obj(o.mine), plan: Plan = {}, memo: Mine['memo'] = {}, slot: Mine['slot'] = {}
  for (const [k, v] of Object.entries(obj(o.plan))) if (canPlace(k) && nums(v).length) plan[k] = nums(v)
  for (const [k, v] of Object.entries(obj(mine.memo))) if (isItem(+k) && text(v)) memo[+k] = text(v)
  for (const [k, v] of Object.entries(obj(mine.slot))) if (isSlot(k) && text(v)) slot[k] = text(v)
  const events = Array.isArray(o.events) ? [...new Map(o.events.filter(isEvent(trip)).map(e => [e.id, { id: e.id, day: e.day, time: e.time, title: e.title, note: e.note }])).values()] : keep
  return { plan, mine: { fav: nums(mine.fav), done: nums(mine.done), memo, slot }, events }
}

const without = (a: number[] | undefined, n: number) => (a ?? []).filter(x => x !== n)
const put = <T extends Record<string | number, string>>(o: T, k: string | number, v: string): T => {
  const c = { ...o } as Record<string | number, string>
  if (v.trim()) c[k] = v; else delete c[k]
  return c as T
}

export function apply(trip: Trip, s: State, op: Op): State {
  const { plan, mine, events } = s
  switch (op.t) {
    case 'place': {
      const p = { ...plan }
      if (op.from) p[op.from] = without(p[op.from], op.no)
      p[op.slot] = [...without(p[op.slot], op.no), op.no]
      return { ...s, plan: p }
    }
    case 'unplace': return { ...s, plan: { ...plan, [op.slot]: without(plan[op.slot], op.no) } }
    case 'clear': return { ...s, plan: {} }
    case 'fav': case 'done': {
      const a = without(mine[op.t], op.no)
      return { ...s, mine: { ...mine, [op.t]: op.on ? [...a, op.no] : a } }
    }
    case 'memo': return { ...s, mine: { ...mine, memo: put(mine.memo, op.no, op.text) } }
    case 'slotMemo': return { ...s, mine: { ...mine, slot: put(mine.slot, op.slot, op.text) } }
    case 'event': return { ...s, events: [...events.filter(e => e.id !== op.ev.id), op.ev] }
    case 'unevent': return { ...s, events: events.filter(e => e.id !== op.id) }
    case 'restore': return clean(trip, op.state, events)
  }
}
