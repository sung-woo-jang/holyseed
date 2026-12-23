// 여행 일정표의 상태 규칙. dashboard/src/tools/trip-planner/lib/state.ts 와 같은 규칙을 쓰므로 함께 고친다.

export interface TripDay {
  iso: string;
  d: string;
  w: string;
  /** 칸 번호 → 그 칸에 보여 줄 팁 항목 번호 */
  tips?: Record<string, number[]>;
  /** 배치할 수 없는 칸 번호 */
  lock?: number[];
}

export interface TripEvent {
  id: string;
  day: number;
  time: string;
  title: string;
  note: string;
}

export interface TripState {
  plan: Record<string, number[]>;
  mine: { fav: number[]; done: number[]; memo: Record<string, string>; slot: Record<string, string> };
  events: TripEvent[];
}

export type TripOp =
  | { t: 'place'; slot: string; no: number; from?: string }
  | { t: 'unplace'; slot: string; no: number }
  | { t: 'clear' }
  | { t: 'fav' | 'done'; no: number; on: boolean }
  | { t: 'memo'; no: number; text: string }
  | { t: 'slotMemo'; slot: string; text: string }
  | { t: 'event'; ev: TripEvent }
  | { t: 'unevent'; id: string }
  | { t: 'restore'; state: unknown };

export const TEXT_MAX = 500;
export const TITLE_MAX = 60;
export const NOTE_MAX = 200;
const SLOT_COUNT = 4;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const without = (a: number[] | undefined, n: number) => (a ?? []).filter((x) => x !== n);

function put(o: Record<string, string>, k: string, v: string): Record<string, string> {
  const c = { ...o };
  if (v.trim()) c[k] = v;
  else delete c[k];
  return c;
}

/** 날짜와 항목 번호를 알아야 판단할 수 있는 규칙을 묶는다 */
export function tripRules(days: TripDay[], itemNos: Iterable<number>) {
  const nos = new Set(itemNos);
  const isItem = (n: unknown): n is number => typeof n === 'number' && nos.has(n);

  const isSlot = (k: unknown): k is string => {
    const m = typeof k === 'string' ? /^(\d{1,2})-(\d)$/.exec(k) : null;
    return !!m && String(Number(m[1])) === m[1] && Number(m[1]) < days.length && Number(m[2]) < SLOT_COUNT;
  };
  const canPlace = (k: unknown): k is string => {
    if (!isSlot(k)) return false;
    const [d, s] = k.split('-').map(Number);
    return !days[d].lock?.includes(s);
  };
  const isEvent = (v: unknown): v is TripEvent => {
    const e = obj(v);
    return (
      typeof e.id === 'string' &&
      /^[\w-]{1,40}$/.test(e.id) &&
      Number.isInteger(e.day) &&
      !!days[e.day as number] &&
      typeof e.time === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(e.time) &&
      isText(e.title, TITLE_MAX) &&
      !!e.title.trim() &&
      isText(e.note, NOTE_MAX)
    );
  };
  const pickEvent = ({ id, day, time, title, note }: TripEvent): TripEvent => ({ id, day, time, title, note });

  /** 백업이나 저장된 값에서 규칙에 맞는 것만 남긴다. events가 없으면 keep을 그대로 둔다. */
  function clean(input: unknown, keep: TripEvent[] = []): TripState {
    const o = obj(input);
    const mine = obj(o.mine);
    const nums = (v: unknown) => [...new Set(Array.isArray(v) ? v : [])].filter(isItem);
    const texts = (v: unknown, ok: (k: string) => boolean) =>
      Object.fromEntries(
        Object.entries(obj(v))
          .filter(([k, t]) => ok(k) && typeof t === 'string' && t.trim())
          .map(([k, t]) => [k, (t as string).slice(0, TEXT_MAX)]),
      );
    const plan: TripState['plan'] = {};
    for (const [k, v] of Object.entries(obj(o.plan))) {
      const a = canPlace(k) ? nums(v) : [];
      if (a.length) plan[k] = a;
    }
    return {
      plan,
      mine: {
        fav: nums(mine.fav),
        done: nums(mine.done),
        memo: texts(mine.memo, (k) => isItem(Number(k))),
        slot: texts(mine.slot, isSlot),
      },
      events: Array.isArray(o.events)
        ? [...new Map(o.events.filter(isEvent).map((e) => [e.id, pickEvent(e)])).values()]
        : keep,
    };
  }

  function validOp(input: unknown): input is TripOp {
    const o = obj(input);
    switch (o.t) {
      case 'place':
        return canPlace(o.slot) && isItem(o.no) && (o.from === undefined || canPlace(o.from));
      case 'unplace':
        return canPlace(o.slot) && isItem(o.no);
      case 'clear':
        return true;
      case 'fav':
      case 'done':
        return isItem(o.no) && typeof o.on === 'boolean';
      case 'memo':
        return isItem(o.no) && isText(o.text, TEXT_MAX);
      case 'slotMemo':
        return isSlot(o.slot) && isText(o.text, TEXT_MAX);
      case 'event':
        return isEvent(o.ev);
      case 'unevent':
        return typeof o.id === 'string';
      case 'restore':
        return !!o.state && typeof o.state === 'object';
      default:
        return false;
    }
  }

  function apply(s: TripState, op: TripOp): TripState {
    const { plan, mine, events } = s;
    switch (op.t) {
      case 'place': {
        const p = { ...plan };
        if (op.from) p[op.from] = without(p[op.from], op.no);
        p[op.slot] = [...without(p[op.slot], op.no), op.no];
        return { ...s, plan: p };
      }
      case 'unplace':
        return { ...s, plan: { ...plan, [op.slot]: without(plan[op.slot], op.no) } };
      case 'clear':
        return { ...s, plan: {} };
      case 'fav':
      case 'done': {
        const a = without(mine[op.t], op.no);
        return { ...s, mine: { ...mine, [op.t]: op.on ? [...a, op.no] : a } };
      }
      case 'memo':
        return { ...s, mine: { ...mine, memo: put(mine.memo, String(op.no), op.text) } };
      case 'slotMemo':
        return { ...s, mine: { ...mine, slot: put(mine.slot, op.slot, op.text) } };
      case 'event':
        return { ...s, events: [...events.filter((e) => e.id !== op.ev.id), pickEvent(op.ev)] };
      case 'unevent':
        return { ...s, events: events.filter((e) => e.id !== op.id) };
      case 'restore':
        return clean(op.state, events);
    }
  }

  return { clean, validOp, apply };
}
