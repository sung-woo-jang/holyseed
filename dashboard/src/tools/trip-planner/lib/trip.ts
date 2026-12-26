import { createContext, useContext } from 'react'

export interface Item {
  no: number
  kind: string
  name: string
  memo: string
  src: string
  links: string[]
  region: string
  prio: string
  hours: string
  budget: string
  check: string
  videos: string[]
  pics: string[]
  /** 표지를 바꿀 때마다 올리는 번호. 브라우저에 남은 옛 표지를 쓰지 않게 한다 */
  cover?: number
  /** 구글맵에서 찾을 말(가게 이름이나 주소). 있으면 숙소에서 가는 길을 볼 수 있다 */
  place?: string
  /** 숙소에서 도보 거리(km) */
  km?: number
}
export interface Day {
  iso: string
  d: string
  w: string
  tips?: Record<string, number[]>
  lock?: number[]
}
/** 시각이 정해진 일정. 시간대 칸은 시각으로 정한다. */
export interface Ev {
  id: string
  day: number
  time: string
  title: string
  note: string
}
/** 서버의 trip.json. 여행마다 다른 내용은 모두 여기서 온다(저장소에 적지 않는다). */
export interface TripInfo {
  title: string
  period: string
  stay?: { name: string; note: string; label: string; place?: string }
  days: Day[]
  /** 항목 번호 → 휴관일 */
  closed?: Record<string, string[]>
  /** 노선 순서대로 보일 지역. 첫 지역 다음에 숙소를 표시한다 */
  line: string[]
  etc: string[]
  /** 일정 id가 <id>-dep, <id>-arr 인 항공편 */
  flights?: { id: string; from: string; to: string }[]
  /** 전화 국가번호 */
  dial?: string
}

export const SLOTS = ['오전', '점심', '오후', '저녁']
export const SLOT_TIME = ['09:00', '12:00', '15:00', '18:00']
const slotOfTime = (t: string) => (t < '12:00' ? 0 : t < '15:00' ? 1 : t < '18:00' ? 2 : 3)
export const eventsAt = (evs: Ev[], d: number, s: number) =>
  evs.filter((e) => e.day === d && slotOfTime(e.time) === s).sort((a, b) => a.time.localeCompare(b.time))
export const slotKey = (d: number, s: number) => `${d}-${s}`
export const parseSlot = (k: string) => k.split('-').map(Number) as [number, number]
export const regionName = (r: string) => (r === '미정' ? '위치 확인 필요' : r === '공통' ? '지역 무관' : r)

/** 여행 정보와 항목 목록에서 화면이 쓰는 조회 함수를 만든다 */
export function makeTrip(info: TripInfo, items: Item[], mediaToken: string) {
  const index = new Map(items.map((i) => [i.no, i]))
  const days = info.days
  const locked = (d: number, s: number) => !!days[d].lock?.includes(s)
  const isSlot = (k: unknown): k is string => {
    if (typeof k !== 'string' || !/^\d{1,2}-\d$/.test(k)) return false
    const [d, s] = parseSlot(k)
    return slotKey(d, s) === k && !!days[d] && !!SLOTS[s]
  }
  return {
    info,
    /** 최근에 저장한 게시물이 앞에 오도록 서버가 정렬해 준다 */
    items,
    days,
    kinds: [...new Set([...items].sort((a, b) => a.no - b.no).map((i) => i.kind))],
    byNo: (n: number) => index.get(n)!,
    isItem: (n: unknown): n is number => typeof n === 'number' && index.has(n),
    locked,
    isSlot,
    canPlace: (k: unknown): k is string => isSlot(k) && !locked(...parseSlot(k)),
    closed: (d: number, n: number) => !!info.closed?.[n]?.includes(days[d].iso),
    slotName: (k: string) => {
      const [d, s] = parseSlot(k)
      return `${days[d].d} ${SLOTS[s]}`
    },
    media: (n: number, kind: 'thumb' | 'photo' | 'video', x = 0) => `/api/ad/trip/media/${mediaToken}/${n}/${kind}/${x}`,
  }
}
export type Trip = ReturnType<typeof makeTrip>

export const TripContext = createContext<Trip | null>(null)
export function useTrip(): Trip {
  const t = useContext(TripContext)
  if (!t) throw new Error('TripContext 안에서만 쓸 수 있어요')
  return t
}
