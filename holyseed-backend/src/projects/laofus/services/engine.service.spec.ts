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
function make(
  o: {
    state?: object;
    price?: string;
    bp?: string;
    holding?: string;
    rows?: Row[];
    open?: object[];
    sellPrice?: string;
  } = {},
) {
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
  const canceledIds = new Set(['o1', 'o2', 'o3', 'o4', 'o5']);
  const canceled = (id: string) => canceledIds.has(id);
  const toss = {
    getOrder: jest.fn((id: string) =>
      Promise.resolve({
        orderId: id,
        status: canceled(id) ? 'CANCELED' : 'PENDING',
        quantity: id === 'o1' ? '6' : '1',
        price: o.sellPrice ?? '51.64',
        execution: { filledQuantity: '0' },
      }),
    ),
    getUsMarketCalendar: () => Promise.resolve({ previousBusinessDay: DAY, today: DAY, nextBusinessDay: NEXT }),
    getHolding: () => Promise.resolve({ quantity: o.holding ?? '59' }),
    getPrice: () => Promise.resolve({ lastPrice: o.price ?? '36.07' }),
    getBuyingPower: () => Promise.resolve(o.bp ?? '2132.29'),
    getOrders: () => Promise.resolve({ orders: o.open ?? [] }),
    sellLoc: jest.fn((_s: string, _q: string, _p: string, cid: string) => Promise.resolve({ orderId: `new-${cid}` })),
    sellByLimit: jest.fn((_s: string, _q: string, _p: string, cid: string) =>
      Promise.resolve({ orderId: `new-${cid}` }),
    ),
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
  return { engine, toss, rows, events, canceledIds };
}

describe('취소된 주문 다시 걸기', () => {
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

  it('다시 건 주문이 살아 있으면 또 걸지 않는다', async () => {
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

  it('다시 건 주문이 또 취소되면 그것만 원래 주문가 기준으로 다시 건다', async () => {
    const { engine, toss, canceledIds } = make();
    await engine.reconcileOnly({ replaceCanceled: true });
    canceledIds.add('new-imu-20261222-b1-r');
    toss.getPrice = () => Promise.resolve({ lastPrice: '30' });
    await engine.reconcileOnly({ replaceCanceled: true, quiet: true });
    canceledIds.add('new-imu-20261222-b1-r2');
    toss.getPrice = () => Promise.resolve({ lastPrice: '40' });
    await engine.reconcileOnly({ replaceCanceled: true, quiet: true });
    expect(toss.buyLoc.mock.calls.slice(5)).toEqual([
      ['SOXL', '6', '36', 'imu-20261222-b1-r2'],
      ['SOXL', '6', '48', 'imu-20261222-b1-r3'],
    ]);
  });

  it('접수가 실패하면 다음 확인 때 다시 시도한다', async () => {
    const { engine, toss, rows } = make();
    toss.buyLoc.mockRejectedValueOnce(new Error('일시 오류'));
    await engine.reconcileOnly({ replaceCanceled: true });
    expect(rows.some((r) => r.clientOrderId === 'imu-20261222-b1-r')).toBe(false);
    await engine.reconcileOnly({ replaceCanceled: true });
    expect(toss.buyLoc).toHaveBeenCalledTimes(6);
    expect(rows.filter((r) => r.clientOrderId === 'imu-20261222-b1-r')).toHaveLength(1);
  });

  it('응답이 끊겨 기록되지 않은 같은 주문이 토스에 열려 있으면 두 번 걸지 않는다', async () => {
    const { engine, toss, events } = make({
      open: [
        { orderId: 'lost', side: 'BUY', quantity: '6' },
        { orderId: 'o6', side: 'BUY', quantity: '1' },
      ],
    });
    await engine.reconcileOnly({ replaceCanceled: true });
    expect(toss.buyLoc.mock.calls.map((c) => c[3])).toEqual([2, 3, 4, 5].map((n) => `imu-20261222-b${n}-r`));
    expect(events.some((m) => m.includes('기록에 없는 같은 주문'))).toBe(true);
  });

  it('장중 반복 확인은 할 일이 없으면 기록을 남기지 않는다', async () => {
    const { engine, events, canceledIds } = make();
    canceledIds.clear();
    await engine.reconcileOnly({ replaceCanceled: true, quiet: true });
    expect(events).toEqual([]);
  });

  describe('매도', () => {
    const sell = (kind: string, cid: string): Row => ({
      id: 1,
      orderId: 'o1',
      clientOrderId: cid,
      symbol: 'SOXL',
      side: 'SELL',
      kind,
      tBefore: '19.875',
      tAfter: '17.8875',
      requestQuantity: '6',
      cycleId: 2,
      status: 'PENDING',
    });

    it('급등으로 취소된 리버스 첫 매도를 현재가 −20%로 올려 다시 건다 — 매수가능금액과 무관', async () => {
      const { engine, toss, rows } = make({
        state: { mode: 'reverse' },
        rows: [sell('리버스첫매도', 'imu-20261222-rs1')],
        sellPrice: '30.4',
        price: '45',
        bp: '0',
      });
      await engine.reconcileOnly({ replaceCanceled: true });
      expect(toss.sellLoc.mock.calls).toEqual([['SOXL', '6', '36', 'imu-20261222-rs1-r']]);
      expect(rows[1]).toMatchObject({ side: 'SELL', kind: '리버스첫매도', requestQuantity: '6', requestAmount: null });
    });

    it('가격이 내렸으면 원래 매도가보다 낮추지 않는다', async () => {
      const { engine, toss } = make({
        state: { mode: 'reverse' },
        rows: [sell('리버스매도', 'imu-20261222-rs1')],
        sellPrice: '40',
        price: '36',
      });
      await engine.reconcileOnly({ replaceCanceled: true });
      expect(toss.sellLoc.mock.calls[0][2]).toBe('40');
    });

    it('전량매도는 LOC가 아니라 지정가로 다시 건다', async () => {
      const { engine, toss } = make({ rows: [sell('전량매도', 'imu-20261222-s2')], sellPrice: '106.94' });
      await engine.reconcileOnly({ replaceCanceled: true });
      expect(toss.sellByLimit.mock.calls).toEqual([['SOXL', '6', '106.94', 'imu-20261222-s2-r']]);
      expect(toss.sellLoc).not.toHaveBeenCalled();
    });
  });
});
