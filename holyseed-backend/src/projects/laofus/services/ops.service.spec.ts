import { computeCycleProfit, computeStartCash, LaofusOpsService, minPrincipalFor, phaseOf } from './ops.service';

describe('LaofusOps 계산', () => {
  it('상태 구분: 종료 > 일시정지 > 진행', () => {
    expect(phaseOf({ cycleDone: true, paused: true })).toBe('waiting');
    expect(phaseOf({ cycleDone: false, paused: true })).toBe('paused');
    expect(phaseOf({ cycleDone: false, paused: false })).toBe('running');
  });

  it('최소 원금 = 현재가 × 48 (올림)', () => {
    expect(minPrincipalFor(31.2)).toBe(1498);
    expect(minPrincipalFor(10)).toBe(480);
  });

  it('새 사이클 예수금: VR 몫(+모으기 지출)이 Pool 이상이어야 통과', () => {
    const okCase = computeStartCash({ totalCash: 13240, principal: 5000, pool: 7900, dcaSpent: 0 });
    expect(okCase).toEqual({ vrCashAfter: 8240, margin: 340, maxPrincipal: 5340, ok: true });

    const fail = computeStartCash({ totalCash: 13240, principal: 9000, pool: 7900, dcaSpent: 0 });
    expect(fail.ok).toBe(false);
    expect(fail.margin).toBe(-3660);

    // 모으기로 나간 돈은 Pool에 없으니 비교할 때 더해 준다
    const withDca = computeStartCash({ totalCash: 13240, principal: 5500, pool: 7900, dcaSpent: 200 });
    expect(withDca.ok).toBe(true);
    expect(withDca.maxPrincipal).toBe(5540);
  });

  it('사이클 종료 손익 = 잔금 − 원금 + 남은 보유 원가', () => {
    expect(computeCycleProfit({ cash: 1820, principal: 5000, quantity: 12.41, avgPrice: 289.69 })).toEqual({
      costBasis: 3595.05,
      profit: 415.05,
      profitPct: 0.083,
    });
  });
});

describe('리버스모드 전환 취소', () => {
  const order = (status: string, filledQuantity = '0') => ({ status, execution: { filledQuantity } });

  function setup(opts: { firstSold?: boolean; order?: object; cancelError?: string } = {}) {
    const state: Record<string, unknown> = {
      symbol: 'SOXL',
      t: '19.875',
      quantity: '85',
      cycleDone: false,
      paused: false,
      mode: 'reverse',
      reverseFirstSold: opts.firstSold ?? false,
      modePrompt: null,
    };
    const row = { id: 7, orderId: 'o-1', kind: '리버스첫매도', requestQuantity: '8', status: 'PENDING' };
    const modeAtCancel: unknown[] = [];
    const toss = {
      getHolding: jest.fn().mockResolvedValue({ quantity: '85' }),
      cancelOrder: jest.fn().mockImplementation(async () => {
        modeAtCancel.push(state.modePrompt);
        if (opts.cancelError) throw new Error(opts.cancelError);
      }),
      getOrder: jest.fn().mockResolvedValue(opts.order ?? order('CANCELED')),
    };
    const stateRepo = {
      findOne: async () => ({ ...state }),
      update: async (_w: unknown, patch: object) => Object.assign(state, patch),
    };
    const pendingRepo = {
      find: async () => (row.status === 'PENDING' ? [row] : []),
      update: async (_w: unknown, patch: object) => Object.assign(row, patch),
    };
    const eventRepo = { create: (e: unknown) => e, save: jest.fn() };
    const args = [toss, { isRunning: false }, {}, {}, stateRepo, {}, pendingRepo, eventRepo];
    const service = new (LaofusOpsService as unknown as new (...a: unknown[]) => LaofusOpsService)(...args);
    return { service, state, row, toss, modeAtCancel };
  }

  const live = process.env.LAOFUS_LIVE;
  beforeEach(() => {
    process.env.LAOFUS_LIVE = 'true';
  });
  afterEach(() => {
    if (live === undefined) delete process.env.LAOFUS_LIVE;
    else process.env.LAOFUS_LIVE = live;
  });

  it('첫매도를 취소하고 전환 확인 대기로 되돌린다 — 상태를 먼저 바꿔 재접수를 막는다', async () => {
    const x = setup();
    await x.service.execute('mode-cancel');
    expect(x.toss.cancelOrder).toHaveBeenCalledWith('o-1');
    expect(x.modeAtCancel).toEqual(['enter-reverse']);
    expect(x.state).toMatchObject({ mode: 'normal', modePrompt: 'enter-reverse', t: '19.875', quantity: '85' });
    expect(x.row.status).toBe('FAILED');
  });

  it('이미 체결된 주문이면 리버스모드를 유지하고 원장도 그대로 둔다', async () => {
    const x = setup({ order: order('FILLED', '8'), cancelError: '이미 체결' });
    await expect(x.service.execute('mode-cancel')).rejects.toThrow('이미 체결');
    expect(x.state).toMatchObject({ mode: 'reverse', modePrompt: null });
    expect(x.row.status).toBe('PENDING');
  });

  it('첫매도가 반영된 뒤에는 거부한다', async () => {
    const x = setup({ firstSold: true });
    await expect(x.service.execute('mode-cancel')).rejects.toThrow('첫매도 체결 전');
    expect(x.toss.cancelOrder).not.toHaveBeenCalled();
  });
});
