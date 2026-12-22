import { LaofusEngineService } from './engine.service';

type Row = Record<string, unknown> & { id: number; clientOrderId: string; status: string };

const DAY = {
  date: '2026-12-22',
  dayMarket: null,
  preMarket: null,
  regularMarket: { startTime: '2026-12-22T23:30:00+09:00', endTime: '2026-12-23T06:00:00+09:00' },
  afterMarket: null,
};
const NEXT = { ...DAY, date: '2026-12-23', regularMarket: null };

/** 2026-12-22 실제 상황: $51.64 매수 5건(6주+1주×4)이 취소되고 4건은 살아 있음 */
function make(o: { state?: object; price?: string; bp?: string; holding?: string; rows?: Row[] } = {}) {
  const buy = (id: number, n: number, kind: string, status: string): Row => ({
    id,
    orderId: `o${id}`,
    clientOrderId: `imu-20261222-b${n}`,
    symbol: 'SOXL',
    side: 'BUY',
    kind,
    tBefore: '17.875',
    tAfter: kind === '전액' ? '18.875' : '17.875',
    cycleId: 2,
    status,
  });
  const rows: Row[] = o.rows ?? [
    buy(1, 1, '전액', 'PENDING'),
    ...[2, 3, 4, 5].map((n) => buy(n, n, '분할', 'PENDING')),
    ...[6, 7, 8, 9].map((n) => buy(n, n, '분할', 'PENDING')),
  ];
  const canceled = (id: string) => Number(id.slice(1)) <= 5;
  const toss = {
    getOrder: jest.fn((id: string) =>
      Promise.resolve({
        orderId: id,
        status: canceled(id) ? 'CANCELED' : 'PENDING',
        quantity: id === 'o1' ? '6' : '1',
        price: '51.64',
        execution: { filledQuantity: '0' },
      }),
    ),
    getUsMarketCalendar: () => Promise.resolve({ previousBusinessDay: DAY, today: DAY, nextBusinessDay: NEXT }),
    getHolding: () => Promise.resolve({ quantity: o.holding ?? '59' }),
    getPrice: () => Promise.resolve({ lastPrice: o.price ?? '36.07' }),
    getBuyingPower: () => Promise.resolve(o.bp ?? '2132.29'),
    buyLoc: jest.fn((_s: string, _q: string, _p: string, cid: string) => Promise.resolve({ orderId: `new-${cid}` })),
  };
  const state = { cycleDone: false, paused: false, modePrompt: null, mode: 'normal', quantity: '59', ...o.state };
  const events: string[] = [];
  const pendingRepo = {
    exists: () => Promise.resolve(rows.some((r) => r.status === 'PENDING')),
    find: ({ where }: { where: { status?: string } }) =>
      Promise.resolve(rows.filter((r) => !where.status || r.status === where.status)),
    update: ({ id }: { id: number }, v: object) => Promise.resolve(Object.assign(rows.find((r) => r.id === id)!, v)),
    save: (r: Row) => Promise.resolve(rows.push({ ...r, id: rows.length + 1 })),
  };
  const engine = new LaofusEngineService(
    toss as never,
    {} as never,
    { findOne: () => Promise.resolve(state) } as never,
    {} as never,
    {} as never,
    { create: (x: unknown) => x, save: (x: { message: string }) => Promise.resolve(events.push(x.message)) } as never,
    pendingRepo as never,
    {} as never,
  );
  return { engine, toss, rows, events };
}

describe('취소된 매수 다시 걸기', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-22T23:40:00+09:00'), doNotFake: ['nextTick'] }));
  afterEach(() => jest.useRealTimers());

  it('취소된 5건(10주)만 현재가 +20%로 낮춰 다시 건다', async () => {
    const { engine, toss, rows } = make();
    await engine.reconcileOnly({ replaceCanceled: true });
    expect(toss.buyLoc.mock.calls).toEqual([
      ['SOXL', '6', '43.28', 'imu-20261222-b1-r'],
      ...[2, 3, 4, 5].map((n) => ['SOXL', '1', '43.28', `imu-20261222-b${n}-r`]),
    ]);
    expect(rows.find((r) => r.clientOrderId === 'imu-20261222-b1-r')).toMatchObject({
      kind: '전액',
      status: 'PENDING',
      tAfter: '18.875',
    });
  });

  it('두 번 실행해도 한 번만 다시 건다', async () => {
    const { engine, toss } = make();
    await engine.reconcileOnly({ replaceCanceled: true });
    await engine.reconcileOnly({ replaceCanceled: true });
    expect(toss.buyLoc).toHaveBeenCalledTimes(5);
  });

  it('가격이 회복됐으면 원래 주문가보다 올리지 않는다', async () => {
    const { engine, toss } = make({ price: '50' });
    await engine.reconcileOnly({ replaceCanceled: true });
    expect(toss.buyLoc.mock.calls[0][2]).toBe('51.64');
  });

  it.each([
    ['일시정지', { state: { paused: true } }],
    ['모드 전환 확인 대기', { state: { modePrompt: 'enter-reverse' } }],
    ['사이클 종료', { state: { cycleDone: true } }],
    ['보유수량 불일치', { holding: '60' }],
    ['매수가능금액 부족', { bp: '100' }],
  ])('%s이면 다시 걸지 않는다', async (_name, o) => {
    const { engine, toss } = make(o);
    await engine.reconcileOnly({ replaceCanceled: true });
    expect(toss.buyLoc).not.toHaveBeenCalled();
  });

  it('정규장이 아니거나 옵션이 꺼져 있으면 다시 걸지 않는다', async () => {
    const off = make();
    await off.engine.reconcileOnly();
    expect(off.toss.buyLoc).not.toHaveBeenCalled();
    jest.setSystemTime(new Date('2026-12-23T06:05:00+09:00'));
    const closed = make();
    await closed.engine.reconcileOnly({ replaceCanceled: true });
    expect(closed.toss.buyLoc).not.toHaveBeenCalled();
  });
});
