/** 접수 흐름 — 중복 방지, 놓친 접수 재시도, 자정 넘긴 장중의 거래일, 리버스 확인 요청 시점 */
import { Logger } from '@nestjs/common';
import { LaofusEngineService } from './engine.service';
import { LaofusOpsService } from './ops.service';

type Row = Record<string, unknown> & {
  id: number;
  orderId: string;
  clientOrderId: string;
  side: string;
  status: string;
};

const day = (date: string, next: string) => ({
  date,
  dayMarket: null,
  preMarket: null,
  regularMarket: { startTime: `${date}T23:30:00+09:00`, endTime: `${next}T06:00:00+09:00` },
  afterMarket: null,
});
const DAYS = [day('2026-12-22', '2026-12-23'), day('2026-12-23', '2026-12-24'), day('2026-12-24', '2026-12-25')];

function make(
  o: { state?: object; rows?: Row[]; fail?: (cid: string) => boolean; open?: object[]; closes?: object[] } = {},
) {
  const rows: Row[] = o.rows ?? [];
  const status = new Map<string, string>();
  const opts = { fail: o.fail ?? (() => false), open: o.open ?? [] };
  const sent: string[] = [];
  const events: string[] = [];
  const place = (_s: string, _q: string, _p: string, cid: string) => {
    if (opts.fail(cid)) return Promise.reject(new Error('접수 거부'));
    sent.push(cid);
    return Promise.resolve({ orderId: `t-${cid}-${sent.length}` });
  };
  const toss = {
    getOrder: (id: string) =>
      Promise.resolve({
        orderId: id,
        status: status.get(id) ?? 'PENDING',
        quantity: '1',
        price: '40',
        execution: { filledQuantity: '0' },
      }),
    getOrders: () => Promise.resolve({ orders: opts.open }),
    getHolding: () => Promise.resolve({ quantity: '72' }),
    // 토스 캘린더의 today는 KST 날짜다
    getUsMarketCalendar: () => {
      const kst = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
      const i = DAYS.findIndex((d) => d.date === kst);
      const none = { ...DAYS[0], date: '2000-01-01', regularMarket: null };
      return Promise.resolve({
        previousBusinessDay: DAYS[i - 1] ?? none,
        today: DAYS[i],
        nextBusinessDay: DAYS[i + 1] ?? none,
      });
    },
    getPrice: () => Promise.resolve({ lastPrice: '38' }),
    getBuyingPower: () => Promise.resolve('5000'),
    getCandles: () =>
      Promise.resolve({
        candles:
          o.closes ??
          ['2026-12-23', '2026-12-22', '2026-12-21', '2026-12-18', '2026-12-17', '2026-12-16'].map((d, i) => ({
            timestamp: `${d}T14:00:00.000+09:00`,
            closePrice: String([99, 38, 44, 45, 45, 36][i]),
          })),
      }),
    buyLoc: jest.fn(place),
    sellLoc: jest.fn(place),
    sellByLimit: jest.fn(place),
  };
  const state: Record<string, unknown> = {
    t: '18.875',
    quantity: '72',
    avgPrice: '89.1143',
    cash: '617.11',
    principal: '7000',
    cycleNo: 2,
    cycleDone: false,
    paused: false,
    mode: 'normal',
    modePrompt: null,
    reverseFirstSold: false,
    lastBuyDecisionUsDate: null,
    lastSellDecisionUsDate: null,
    ...o.state,
  };
  const stateRepo = {
    findOne: () => Promise.resolve({ ...state }),
    update: (_w: unknown, v: object) => Promise.resolve(Object.assign(state, v)),
  };
  const pendingRepo = {
    exists: () => Promise.resolve(rows.some((r) => r.status === 'PENDING')),
    find: ({ where }: { where: { status?: string; clientOrderId?: { value: string } } }) =>
      Promise.resolve(
        rows.filter(
          (r) =>
            (!where.status || r.status === where.status) &&
            (!where.clientOrderId || r.clientOrderId.startsWith(where.clientOrderId.value.replace('%', ''))),
        ),
      ),
    count: () => Promise.resolve(rows.filter((r) => r.status === 'PENDING').length),
    update: ({ id }: { id: number }, v: object) => Promise.resolve(Object.assign(rows.find((r) => r.id === id)!, v)),
    save: (r: Row) => Promise.resolve(rows.push({ ...r, id: rows.length + 1 })),
  };
  const cycleRepo = {
    findOne: () => Promise.resolve({ id: 2, cycleNo: 2, principal: '7000', endDate: '2026-12-22' }),
    update: () => Promise.resolve(),
    save: () => Promise.resolve(),
  };
  const eventRepo = {
    create: (x: unknown) => x,
    save: (x: { message: string }) => Promise.resolve(events.push(x.message)),
  };
  const engine = new LaofusEngineService(
    toss as never,
    {} as never,
    stateRepo as never,
    cycleRepo as never,
    {} as never,
    eventRepo as never,
    pendingRepo as never,
    {} as never,
  );
  const byName: Record<string, unknown> = {
    LaofusEngineState: stateRepo,
    LaofusCycle: cycleRepo,
    LaofusEvent: eventRepo,
  };
  const ds = {
    query: () => Promise.resolve([]),
    transaction: (f: (m: unknown) => unknown) =>
      f({
        getRepository: (e: { name: string }) => ({
          ...(byName[e.name] as object),
          findOne: () => Promise.resolve(null),
        }),
      }),
  };
  const ops = new LaofusOpsService(
    toss as never,
    engine,
    {
      getNextRuns: () => [
        {
          at: new Date(
            Date.now() < Date.parse('2026-12-23T10:00:00+09:00')
              ? '2026-12-23T10:00:00+09:00'
              : '2026-12-24T10:00:00+09:00',
          ).toISOString(),
        },
      ],
      getNextCatchUp: () => new Date(Date.now() + 10 * 60_000).toISOString(),
    } as never,
    ds as never,
    stateRepo as never,
    cycleRepo as never,
    pendingRepo as never,
    eventRepo as never,
  );
  return { engine, ops, toss, rows, state, sent, events, status, opts };
}

const at = (kst: string) => jest.setSystemTime(new Date(`${kst}+09:00`));
const LIVE = { live: true, force: false, injectedPrice: null };
const FORCE = { ...LIVE, force: true };

describe('라오어 접수 흐름', () => {
  const env = process.env.LAOFUS_LIVE;
  beforeAll(() => Logger.overrideLogger(false));
  afterAll(() => Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose']));
  beforeEach(() => {
    process.env.LAOFUS_LIVE = 'true';
    jest.useFakeTimers({ now: new Date('2026-12-23T10:00:00+09:00'), doNotFake: ['nextTick'] });
  });
  afterEach(() => {
    process.env.LAOFUS_LIVE = env;
    jest.useRealTimers();
  });

  describe('[지금 실행] 중복 방지', () => {
    it('오늘 주문이 걸려 있으면 또 내지 않는다', async () => {
      const { engine, sent } = make();
      await engine.run(LIVE);
      const first = sent.length;
      expect(first).toBeGreaterThan(2);
      at('2026-12-23T16:50:00');
      await engine.run(FORCE);
      expect(sent).toHaveLength(first);
    });

    it('KST 자정이 지난 장중에도 같은 장으로 보고 또 내지 않는다', async () => {
      const { engine, sent, state } = make();
      await engine.run(LIVE);
      const first = sent.length;
      at('2026-12-24T00:30:00');
      await engine.run(LIVE);
      await engine.run(FORCE);
      expect(sent).toHaveLength(first);
      expect(state.lastBuyDecisionUsDate).toBe('2026-12-23');
    });

    it('다음 장에는 정상으로 새로 낸다', async () => {
      const { engine, sent, rows } = make();
      await engine.run(LIVE);
      const first = sent.length;
      for (const r of rows) r.status = 'FAILED';
      at('2026-12-24T10:00:00');
      await engine.run(LIVE);
      expect(sent.slice(first).every((c) => c.startsWith('imu-20261224-'))).toBe(true);
      expect(sent.length).toBe(first * 2);
    });

    it('앱 점검: 매수·매도가 모두 걸려 있으면 실행을 막고, 한쪽이 비면 허용한다', async () => {
      const { engine, ops, rows } = make();
      await engine.run(LIVE);
      const check = async () => (await ops.preview('run')).checks.find((c) => c.key === 'notPlaced');
      expect((await check())?.ok).toBe(false);
      for (const r of rows) if (r.side === 'SELL') r.status = 'FAILED';
      expect((await check())?.ok).toBe(true);
    });
  });

  describe('접수 실패 재시도', () => {
    it('매수가 전부 거부돼도 매도는 나가고, 다음 확인 때 매수만 다시 낸다', async () => {
      const { engine, opts, sent, rows, state } = make({ fail: (c) => c.includes('-b') });
      await engine.run(LIVE);
      expect(sent).toEqual(['imu-20261223-s1', 'imu-20261223-s2']);
      expect(state.lastBuyDecisionUsDate).toBeNull();
      opts.fail = () => false;
      at('2026-12-23T10:10:00');
      await engine.runIfMissed();
      expect(sent.filter((c) => c.includes('-s'))).toHaveLength(2);
      expect(sent.filter((c) => c.includes('-b')).length).toBeGreaterThan(1);
      expect(rows.every((r) => r.status === 'PENDING')).toBe(true);
      const n = sent.length;
      at('2026-12-23T12:10:00');
      await engine.runIfMissed();
      expect(sent).toHaveLength(n);
    });

    it('매도만 실패했으면 오늘 매수가 걸려 있어도 매도를 다시 낸다', async () => {
      const { engine, opts, sent } = make({ fail: (c) => c.includes('-s') });
      await engine.run(LIVE);
      const buys = sent.length;
      opts.fail = () => false;
      at('2026-12-23T10:10:00');
      await engine.runIfMissed();
      expect(sent.slice(buys)).toEqual(['imu-20261223-s1', 'imu-20261223-s2']);
    });

    it('일부만 실패하면 그 주문만 장중 확인 때 같은 수량으로 다시 건다', async () => {
      const { engine, opts, sent, rows, toss } = make({ fail: (c) => c.endsWith('-b1') });
      await engine.run(LIVE);
      const lost = rows.find((r) => r.clientOrderId === 'imu-20261223-b1')!;
      expect(lost).toMatchObject({ status: 'FAILED', kind: '전액' });
      opts.fail = () => false;
      at('2026-12-23T23:40:00');
      await engine.reconcileOnly({ replaceCanceled: true });
      expect(sent[sent.length - 1]).toBe('imu-20261223-b1-r');
      expect(toss.buyLoc.mock.lastCall?.slice(1, 3)).toEqual([lost.requestQuantity, '45.6']);
    });

    it('실패가 이어지면 간격을 두 배씩 늘린다', async () => {
      const { engine, toss } = make({ fail: () => true });
      const calls: string[] = [];
      for (let m = 10; m <= 13 * 60; m += 30) {
        jest.setSystemTime(Date.parse('2026-12-23T10:00:00+09:00') + m * 60_000);
        const before = toss.buyLoc.mock.calls.length;
        await engine.runIfMissed();
        if (toss.buyLoc.mock.calls.length > before) {
          calls.push(
            new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', timeStyle: 'short' }).format(new Date()),
          );
        }
      }
      expect(calls).toEqual(['10:10', '10:40', '11:40', '13:40', '17:40']);
    });

    it('응답이 끊겨 기록에 없는 LOC가 열려 있으면 그 방향은 내지 않는다', async () => {
      const { engine, sent, events } = make({
        open: [{ orderId: 'lost', side: 'BUY', timeInForce: 'CLS', quantity: '7' }],
      });
      await engine.run(LIVE);
      expect(sent.every((c) => c.includes('-s'))).toBe(true);
      expect(events.some((m) => m.includes('기록에 없는 매수 LOC'))).toBe(true);
    });

    it.each([
      ['일시정지', { paused: true }],
      ['사이클 종료', { cycleDone: true }],
      ['모드 확인 대기', { modePrompt: 'enter-reverse', t: '19.875' }],
    ])('%s이면 다시 접수하지 않는다', async (_n, state) => {
      const { engine, sent } = make({ state });
      await engine.runIfMissed();
      expect(sent).toEqual([]);
    });
  });

  describe('리버스모드 전환', () => {
    it('소진되면 마감 뒤 회수에서 바로 확인을 요청하고, 확인하면 그날 접수 시각에 첫 매도가 나간다', async () => {
      at('2026-12-23T06:10:00');
      const { engine, ops, state, sent, toss } = make({ state: { t: '19.875' } });
      await engine.reconcileOnly({ checkMode: true });
      expect(state.modePrompt).toBe('enter-reverse');
      await ops.execute('mode-confirm');
      at('2026-12-23T10:00:00');
      await engine.run(LIVE);
      expect(sent).toEqual(['imu-20261223-rs1']);
      expect(toss.sellLoc.mock.calls[0]!.slice(1, 3)).toEqual(['7', '30.4']);
    });

    it('접수 시각이 지난 뒤 확인해도 다음 확인 때 그날 주문이 나간다', async () => {
      const { engine, ops, sent } = make({ state: { t: '19.875' } });
      await engine.run(LIVE);
      expect(sent).toEqual([]);
      at('2026-12-23T13:00:00');
      expect((await ops.preview('mode-confirm')).preview.nextRunAt).toBe('2026-12-23T04:10:00.000Z');
      await ops.execute('mode-confirm');
      at('2026-12-23T13:10:00');
      await engine.runIfMissed();
      expect(sent).toEqual(['imu-20261223-rs1']);
    });

    it('복귀는 방금 끝난 장의 종가로만 판단한다', async () => {
      const reverse = { mode: 'reverse', reverseFirstSold: true };
      const candle = (d: string, close: string) => ({ timestamp: `${d}T14:00:00.000+09:00`, closePrice: close });
      at('2026-12-24T06:10:00');
      const stale = make({ state: reverse, closes: [candle('2026-12-22', '80')] });
      await stale.engine.reconcileOnly({ checkMode: true });
      expect(stale.state.modePrompt).toBeNull();
      const fresh = make({ state: reverse, closes: [candle('2026-12-23', '80'), candle('2026-12-22', '38')] });
      await fresh.engine.reconcileOnly({ checkMode: true });
      expect(fresh.state.modePrompt).toBe('exit-reverse');
    });

    it('자정 넘긴 장중에는 진행 중인 일봉을 별지점 계산에서 뺀다', async () => {
      at('2026-12-24T00:10:00');
      const { engine, toss } = make({ state: { mode: 'reverse', reverseFirstSold: true, t: '18' } });
      await engine.run(LIVE);
      // (38+44+45+45+36)/5 = 41.6 — 진행 중인 12-23 봉(99)이 섞이면 54.2
      expect(toss.sellLoc.mock.calls[0]![2]).toBe('41.6');
    });

    it('새 사이클은 리버스 상태를 물려받지 않고, 안내한 다음 예약 실행부터 주문한다', async () => {
      at('2026-12-23T13:00:00');
      const { engine, ops, state, sent, toss } = make({
        state: { mode: 'reverse', reverseFirstSold: true, modePrompt: 'exit-reverse', cycleDone: true, cash: '0' },
      });
      toss.getBuyingPower = () => Promise.resolve('9000');
      await ops.execute('start-cycle', 5000);
      expect(state).toMatchObject({ mode: 'normal', reverseFirstSold: false, modePrompt: null, t: '0', cycleNo: 3 });
      at('2026-12-23T13:10:00');
      await engine.runIfMissed();
      expect(sent).toEqual([]);
      at('2026-12-24T10:00:00');
      await engine.run(LIVE);
      expect(sent[0]).toMatch(/^imu-20261224-cyc-/);
    });
  });
});
