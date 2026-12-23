import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError } from '@/api/client'
import { apply, type Op, type State } from './state'
import { makeTrip, type Item, type TripInfo } from './trip'

export interface Loaded {
  trip: TripInfo
  items: Item[]
  state: State
  mediaToken: string
}
export const loadTrip = () => api.get<Loaded>('/ad/trip')

const KEY = 'trip-pending-v1'
const BATCH = 100
const typing = () => !!document.activeElement?.matches('textarea')

/** 바꾼 내용을 화면에 바로 반영하고 서버에 순서대로 보낸다. 연결이 끊기면 브라우저에 두었다가 다시 보낸다. */
export function useSync(initial: Loaded, onReject: () => void) {
  const [loaded, setLoaded] = useState(initial)
  const [state, setState] = useState(initial.state)
  const [offline, setOffline] = useState<false | 'network' | 'login'>(false)
  const trip = useMemo(() => makeTrip(loaded.trip, loaded.items, loaded.mediaToken), [loaded])
  const tripRef = useRef(trip)
  const queue = useRef<Op[]>([]), sending = useRef(0), epoch = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const reject = useRef(onReject)
  useEffect(() => { reject.current = onReject; tripRef.current = trip })

  const persist = () => {
    try { if (queue.current.length) localStorage.setItem(KEY, JSON.stringify(queue.current)); else localStorage.removeItem(KEY) } catch { /* 저장 공간이 없으면 메모리에만 둔다 */ }
  }

  const pull = useCallback(async () => {
    if (queue.current.length || typing()) return
    const e = epoch.current
    try {
      const next = await loadTrip()
      if (e !== epoch.current || typing()) return
      // 항목이나 토큰이 그대로면 재생 중인 영상이 끊기지 않게 둔다
      setLoaded(old => old.mediaToken === next.mediaToken && JSON.stringify([old.trip, old.items]) === JSON.stringify([next.trip, next.items]) ? old : next)
      setState(next.state)
    } catch { /* 다음에 화면을 볼 때 다시 읽는다 */ }
  }, [])

  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    if (sending.current) return
    while (queue.current.length) {
      const ops = queue.current.slice(0, BATCH)
      sending.current = ops.length
      let next: State | undefined, status = 0
      try { next = await api.post<State>('/ad/trip/ops', { ops }) } catch (e) { status = e instanceof ApiError ? e.status : 0 }
      sending.current = 0
      // 내용이 잘못된 변경(400)만 버린다. 연결·로그인·서버 문제는 남겨 두고 다시 보낸다.
      if (!next && status !== 400) {
        setOffline(status === 401 ? 'login' : 'network')
        timer.current = setTimeout(flush, status === 401 ? 30000 : 5000)
        return
      }
      queue.current.splice(0, ops.length)
      persist()
      setOffline(false)
      if (!next) { reject.current(); epoch.current++; void pull() }
      else if (!queue.current.length) setState(next)
    }
  }, [pull])

  const send = useCallback((op: Op) => {
    epoch.current++
    setState(s => apply(tripRef.current, s, op))
    // 메모는 글자마다 바뀌므로 아직 보내지 않은 같은 메모는 마지막 것만 남긴다
    const q = queue.current, last = q.length - 1, p = q[last]
    const same = last >= sending.current && ((op.t === 'memo' && p.t === 'memo' && p.no === op.no) || (op.t === 'slotMemo' && p.t === 'slotMemo' && p.slot === op.slot))
    if (same) q[last] = op; else q.push(op)
    persist()
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, op.t === 'memo' || op.t === 'slotMemo' ? 400 : 0)
  }, [flush])

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]')
      if (Array.isArray(saved) && saved.length && !queue.current.length) {
        queue.current = saved
        setState(s => saved.reduce((a: State, op: Op) => apply(tripRef.current, a, op), s))
      }
    } catch { /* 깨진 기록은 무시한다 */ }
    void flush()
    const wake = () => { if (document.visibilityState !== 'visible') return void flush(); if (queue.current.length) void flush(); else void pull() }
    addEventListener('online', wake); addEventListener('focus', wake); document.addEventListener('visibilitychange', wake)
    return () => {
      clearTimeout(timer.current)
      // 도구를 나가면 타이머가 사라지므로 남은 변경을 바로 보낸다
      void flush()
      removeEventListener('online', wake); removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake)
    }
  }, [flush, pull])

  return { trip, state, send, offline }
}
