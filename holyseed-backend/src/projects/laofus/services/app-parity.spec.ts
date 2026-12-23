/**
 * 앱(ad-native)의 라오어 계산이 엔진과 같은지 지키는 테스트.
 * ad-native는 이 패키지를 import할 수 없어 계산을 복제해 쓴다. 한쪽만 고치면 여기서 실패한다.
 * - 순수 함수: 같은 입력 수천 개에서 결과가 같은지
 * - 예상 화면: 실제 엔진을 가짜 증권사로 돌려(접수 → 종가 체결 → 회수) 나온 상태와 앱의 예상이 같은지
 */
import { Logger } from '@nestjs/common';
import * as engine from '../core/engine';
import type { ImuState } from '../core/engine';
import { LaofusCycle } from '../entities/cycle.entity';
import { LaofusEngineState } from '../entities/engine-state.entity';
import { LaofusPendingOrder } from '../entities/pending-order.entity';
import { LaofusTrade } from '../entities/trade.entity';
import { LaofusEngineService } from './engine.service';

interface ForecastOrder {
  side: 'BUY' | 'SELL';
  kind: string;
  quantity: number;
  price: number | null;
}
interface AppForecast {
  forecastSource(
    status: unknown,
    soxl: unknown,
    s: ImuState,
    partial: boolean,
  ): { status: string; orders?: ForecastOrder[] };
  simulateClose(s: ImuState, orders: ForecastOrder[], close: number): { after: ImuState; cycleDone: boolean };
}
// CI에는 ad-native의 의존성이 없어 타입을 끌어오지 않게 실행 시점에만 읽는다
const appCore: typeof engine = jest.requireActual('../../../../../ad-native/src/lib/laofus-core');
const app: AppForecast = jest.requireActual('../../../../../ad-native/src/lib/laofus-forecast');

/** 시드 고정 난수 — 실패하면 언제나 같은 입력으로 재현된다 */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EDGE_T = [0, 0.5, 9.5, 9.9999, 10, 10.0001, 18.875, 19, 19.0001, 20];

function randomState(r: () => number): ImuState {
  const pick = r();
  const T =
    pick < 0.2
      ? EDGE_T[Math.floor(r() * EDGE_T.length)]
      : pick < 0.6
        ? Math.floor(r() * 80) / 4
        : engine.round4(r() * 20);
  const whole = Math.floor(r() < 0.3 ? r() * 6 : r() * 400);
  return {
    cycle: 2,
    T,
    quantity: r() < 0.3 ? engine.round6(whole + r()) : whole,
    avgPrice: engine.round4(3 + r() * 250),
    cash: engine.round2(r() < 0.1 ? -r() * 300 : r() * 12000),
    principal: 10000,
  };
}

interface FakeOrder {
  orderId: string;
  side: 'BUY' | 'SELL';
  loc: boolean;
  quantity: number;
  price: number;
  fillPrice: number | null;
}
type Pending = Record<string, unknown> & {
  id: number;
  orderId: string;
  kind: string;
  side: string;
  tAfter: string;
  status: string;
};

const US_DAY = {
  date: '2026-12-22',
  regularMarket: { startTime: '2026-12-22T23:30:00+09:00', endTime: '2026-12-23T06:00:00+09:00' },
};

/** 토스는 미국 주식 주문가를 $1 이상이면 소수 둘째, 미만이면 넷째 자리에서 버린다(toss-openapi.json OrderCreateRequest.price) */
function truncateLikeToss(price: string): number {
  const [int, frac = ''] = price.split('.');
  return Number(`${int}.${frac.slice(0, Number(price) >= 1 ? 2 : 4)}`);
}

/** 실제 엔진 + 메모리 증권사·DB */
function makeEngine(s: ImuState, price: number, reverse?: { firstSold: boolean; closes: number[] }) {
  const orders: FakeOrder[] = [];
  const pendings: Pending[] = [];
  const errors: string[] = [];
  const row = {
    cycleNo: s.cycle,
    t: String(s.T),
    quantity: String(s.quantity),
    avgPrice: String(s.avgPrice),
    cash: String(s.cash),
    principal: String(s.principal),
    cycleDone: false,
    paused: false,
    modePrompt: null,
    mode: reverse ? 'reverse' : 'normal',
    reverseFirstSold: reverse?.firstSold ?? false,
  };
  const place = (side: 'BUY' | 'SELL', loc: boolean) => (_symbol: string, quantity: string, p: string) => {
    const orderId = `o${orders.length + 1}`;
    orders.push({ orderId, side, loc, quantity: Number(quantity), price: truncateLikeToss(p), fillPrice: null });
    return Promise.resolve({ orderId });
  };
  const toss = {
    getHolding: () => Promise.resolve({ quantity: String(s.quantity) }),
    getUsMarketCalendar: () => Promise.resolve({ previousBusinessDay: US_DAY, today: US_DAY, nextBusinessDay: US_DAY }),
    getPrice: () => Promise.resolve({ lastPrice: String(price) }),
    getBuyingPower: () => Promise.resolve('100000000'),
    getOrders: () => Promise.resolve({ orders: [] }),
    getCandles: () =>
      Promise.resolve({
        candles: (reverse?.closes ?? []).map((c, i) => ({
          timestamp: `2020-01-${20 - i}T00:00:00`,
          closePrice: String(c),
        })),
      }),
    buyLoc: place('BUY', true),
    sellLoc: place('SELL', true),
    sellByLimit: place('SELL', false),
    getOrder: (id: string) => {
      const o = orders.find((x) => x.orderId === id)!;
      const filled = o.fillPrice !== null;
      return Promise.resolve({
        orderId: id,
        status: filled ? 'FILLED' : 'CANCELED',
        execution: {
          filledQuantity: filled ? String(o.quantity) : '0',
          averageFilledPrice: String(o.fillPrice),
          filledAmount: filled ? String(engine.round2(o.fillPrice! * o.quantity)) : '0',
        },
      });
    },
  };
  const query = () => {
    const q: Record<string, unknown> = {
      getRawOne: () => Promise.resolve({ max: 0 }),
      getRawMany: () => Promise.resolve([]),
    };
    for (const m of ['select', 'addSelect', 'where', 'groupBy']) q[m] = () => q;
    return q;
  };
  const stateRepo = {
    findOne: () => Promise.resolve({ ...row }),
    update: (_w: unknown, v: object) => Promise.resolve(Object.assign(row, v)),
  };
  const cycleRepo = { findOne: () => Promise.resolve({ id: 1, principal: '10000' }), update: () => Promise.resolve() };
  const tradeRepo = { createQueryBuilder: query, save: (t: object) => Promise.resolve({ ...t, id: 1 }) };
  const pendingRepo = {
    exists: () => Promise.resolve(pendings.some((p) => p.status === 'PENDING')),
    find: () => Promise.resolve(pendings.filter((p) => p.status === 'PENDING')),
    update: ({ id }: { id: number }, v: object) => Promise.resolve(Object.assign(pendings[id - 1], v)),
    save: (p: Pending) => Promise.resolve(pendings.push({ ...p, id: pendings.length + 1 })),
  };
  const repos = new Map<unknown, unknown>([
    [LaofusEngineState, stateRepo],
    [LaofusCycle, cycleRepo],
    [LaofusTrade, tradeRepo],
    [LaofusPendingOrder, pendingRepo],
  ]);
  const service = new LaofusEngineService(
    toss as never,
    { transaction: (f: (em: unknown) => unknown) => f({ getRepository: (e: unknown) => repos.get(e) }) } as never,
    stateRepo as never,
    cycleRepo as never,
    tradeRepo as never,
    {
      create: (x: unknown) => x,
      save: (x: { level: string; message: string }) =>
        Promise.resolve(x.level === 'error' && !x.message.includes('미체결 종료') ? errors.push(x.message) : 0),
    } as never,
    pendingRepo as never,
    {} as never,
  );
  return { service, orders, pendings, errors, row };
}

/** 체결 결과가 바뀌는 경계(주문가와 그 ±1센트)와 임의 가격 */
function closesFor(orders: FakeOrder[], price: number, r: () => number): number[] {
  const edges = orders
    .flatMap((o) => [o.price - 0.01, o.price, o.price + 0.01])
    .map(engine.round2)
    .filter((p) => p > 0);
  const some = [0, 1, 2].map(() => edges[Math.floor(r() * edges.length)]).filter((p) => p !== undefined);
  return [...some, engine.round2(price * (0.6 + r() * 0.9))];
}

const statusDto = (row: object, pendings: Pending[]) => ({
  state: { ...row },
  pendingOrders: pendings.map((p) => ({ ...p })),
  engine: { nextRuns: [] },
});

/** 접수까지 한 엔진에 종가를 넣어 회수시키고, 그 상태를 앱 예상과 비교한다 */
async function expectSameResult(
  s: ImuState,
  price: number,
  r: () => number,
  reverse?: { firstSold: boolean; closes: number[] },
) {
  const first = makeEngine(s, price, reverse);
  // 접수 전에 앱이 보여 주는 "다음에 걸릴 주문"
  const planned = app.forecastSource(statusDto(first.row, []), { price, orders: [] }, s, false);
  await first.service.run({ live: true, force: true, injectedPrice: null });
  expect(first.errors).toEqual([]);
  if (first.orders.length === 0) {
    expect(planned.orders ?? []).toEqual([]);
    return 0;
  }

  const kindOf = new Map(first.pendings.map((p) => [p.orderId, p.kind]));
  if (!reverse) {
    expect(planned.orders!.map(({ side, kind, quantity, price: p }) => ({ side, kind, quantity, price: p }))).toEqual(
      first.orders.map((o) => ({ side: o.side, kind: kindOf.get(o.orderId), quantity: o.quantity, price: o.price })),
    );
  }

  let checked = 0;
  for (const close of closesFor(first.orders, price, r)) {
    const e = makeEngine(s, price, reverse);
    await e.service.run({ live: true, force: true, injectedPrice: null });
    // 접수 뒤 앱이 보여 주는 "걸려 있는 주문"
    const open = { price, orders: e.orders.map((o) => ({ ...o })) };
    const placed = app.forecastSource(statusDto(e.row, e.pendings), open, s, false);

    for (const o of e.orders) {
      if (o.side === 'BUY' ? close <= o.price : close >= o.price) o.fillPrice = o.loc ? close : o.price;
    }
    await e.service.reconcileOnly();
    expect(e.errors).toEqual([]);

    const actual = {
      T: Number(e.row.t),
      quantity: Number(e.row.quantity),
      avgPrice: Number(e.row.avgPrice),
      cash: Number(e.row.cash),
      cycleDone: e.row.cycleDone,
    };
    const shown = (orders: ForecastOrder[]) => {
      const { after, cycleDone } = app.simulateClose(s, orders, close);
      return { T: after.T, quantity: after.quantity, avgPrice: after.avgPrice, cash: after.cash, cycleDone };
    };
    const input = { s, price, close, reverse };
    expect({ input, ...shown(placed.orders!) }).toEqual({ input, ...actual });
    if (!reverse) expect({ input, ...shown(planned.orders!) }).toEqual({ input, ...actual });
    checked++;
  }
  return checked;
}

describe('앱 라오어 계산 = 엔진', () => {
  beforeAll(() => Logger.overrideLogger(false));
  afterAll(() => Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']));

  it('지표·매수·매도 주문·판단·체결 반영이 5,000개 입력에서 같다', () => {
    const r = rng(20261223);
    expect(appCore.SPLITS).toBe(engine.SPLITS);
    const all = (m: typeof engine, s: ImuState, price: number) => {
      const d = m.decide(s, price);
      const quantity = d.action === 'SELL' ? d.quantity : 3;
      return {
        indicators: m.computeIndicators(s),
        buy: m.computeBuyLocLegs(s),
        buyAtPrice: m.computeBuyLocLegs(s, price),
        sell: m.computeSellLocLegs(s),
        decide: d,
        fill: m.applyFill(s, d, { quantity, price, amount: engine.round2(quantity * price) }),
      };
    };
    for (let i = 0; i < 5000; i++) {
      const s = randomState(r);
      const price = engine.round2(s.avgPrice * (0.3 + r() * 1.4));
      expect({ s, price, ...all(appCore, s, price) }).toEqual({ s, price, ...all(engine, s, price) });
    }
  });

  it('전량매도만 체결된 뒤의 T·보유·잔금이 같다', () => {
    const r = rng(3);
    for (let i = 0; i < 1000; i++) {
      const s = randomState(r);
      const leg = engine.computeSellLocLegs(s).find((l) => l.kind === '전량매도');
      if (!leg) continue;
      const { quantity, price } = leg;
      const expected = engine.applyFill(
        s,
        { action: 'SELL', kind: '전량매도', quantity, tAfter: engine.tAfterFullSell(s.T, quantity, quantity) },
        { quantity, price, amount: engine.round2(price * quantity) },
      );
      expect(app.simulateClose(s, [{ side: 'SELL', ...leg }], price).after).toEqual(expected);
    }
  });

  it('일반모드: 앱의 예상 주문·체결 결과가 엔진을 실제로 돌린 결과와 같다', async () => {
    const r = rng(1);
    let checked = 0;
    for (let i = 0; i < 600; i++) {
      const s = randomState(r);
      if (s.T === 0 || s.quantity <= 0 || s.T > 19) continue; // 첫 매수·소진은 앱이 예상을 보여 주지 않는다
      checked += await expectSameResult(s, engine.round2(s.avgPrice * (0.4 + r() * 1.1)), r);
    }
    expect(checked).toBeGreaterThan(1500);
  });

  it('리버스모드: 걸린 주문의 체결 예상이 엔진 결과와 같다', async () => {
    const r = rng(2);
    let checked = 0;
    for (let i = 0; i < 200; i++) {
      const s = { ...randomState(r), T: engine.round4(5 + r() * 15) };
      const price = engine.round2(s.avgPrice * (0.3 + r() * 0.4));
      const closes = Array.from({ length: 5 }, () => engine.round2(price * (0.9 + r() * 0.2)));
      checked += await expectSameResult(s, price, r, { firstSold: r() < 0.7, closes });
    }
    expect(checked).toBeGreaterThan(400);
  });
});
