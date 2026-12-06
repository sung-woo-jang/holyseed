import { replayHoldings, usTradeDate, verifyHistory, type HoldingEvent } from './holding-history';

const ev = (p: Partial<HoldingEvent> & Pick<HoldingEvent, 'date' | 'kind' | 'quantity'>): HoldingEvent => ({
  symbol: 'A',
  cash: 0,
  order: 0,
  ...p,
});

describe('usTradeDate', () => {
  it('KST 새벽 체결은 전날 미국 거래일', () => {
    expect(usTradeDate(new Date('2026-12-05T00:30:00+09:00'))).toBe('2026-12-04');
    expect(usTradeDate(new Date('2026-07-16T23:40:00+09:00'))).toBe('2026-07-16');
  });
});

describe('replayHoldings', () => {
  const dates = ['2026-07-01', '2026-07-02', '2026-07-03'];

  it('시작 전 보유분을 이어받고 이동평균 평단을 계산한다', () => {
    const h = replayHoldings(
      [
        ev({ date: '2026-06-01', kind: 'BUY', quantity: 10, cash: 100 }),
        ev({ date: '2026-07-02', kind: 'BUY', quantity: 10, cash: 200 }),
      ],
      dates,
    );
    expect(h.get('2026-07-01')?.get('A')).toEqual({ quantity: 10, avgPrice: 10 });
    expect(h.get('2026-07-02')?.get('A')).toEqual({ quantity: 20, avgPrice: 15 });
  });

  it('매도는 평단을 유지하고 수량만 줄인다, 전량 매도면 평단 null', () => {
    const h = replayHoldings(
      [
        ev({ date: '2026-06-01', kind: 'BUY', quantity: 10, cash: 100 }),
        ev({ date: '2026-07-02', kind: 'SELL', quantity: 4, cash: 80 }),
        ev({ date: '2026-07-03', kind: 'SELL', quantity: 6, cash: 90 }),
      ],
      dates,
    );
    expect(h.get('2026-07-02')?.get('A')).toEqual({ quantity: 6, avgPrice: 10 });
    expect(h.get('2026-07-03')?.get('A')).toEqual({ quantity: 0, avgPrice: null });
  });

  it('같은 날은 order 순으로 처리하고 입고(ADJ)는 수량만 바꾼다', () => {
    const h = replayHoldings(
      [
        ev({ date: '2026-07-01', kind: 'SELL', quantity: 5, cash: 70, order: 2 }),
        ev({ date: '2026-07-01', kind: 'BUY', quantity: 10, cash: 100, order: 1 }),
        ev({ date: '2026-07-03', kind: 'ADJ', quantity: 10 }),
      ],
      dates,
    );
    expect(h.get('2026-07-01')?.get('A')).toEqual({ quantity: 5, avgPrice: 10 });
    expect(h.get('2026-07-03')?.get('A')?.quantity).toBe(15);
  });

  it('소수점 수량 찌꺼기는 0으로 정리', () => {
    const h = replayHoldings(
      [
        ev({ date: '2026-07-01', kind: 'BUY', quantity: 0.3, cash: 3 }),
        ev({ date: '2026-07-02', kind: 'SELL', quantity: 0.3 + 1e-9, cash: 3 }),
      ],
      dates,
    );
    expect(h.get('2026-07-02')?.get('A')).toEqual({ quantity: 0, avgPrice: null });
  });
});

describe('verifyHistory', () => {
  const dates = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04'];
  const hist = replayHoldings(
    [
      ev({ date: '2026-06-01', kind: 'BUY', quantity: 10, cash: 100 }),
      ev({ date: '2026-07-03', kind: 'BUY', quantity: 5, cash: 50 }),
    ],
    dates,
  );

  it('끝점이 현재 보유와 같고 스냅샷도 맞으면 첫날부터 확정', () => {
    const v = verifyHistory('A', hist, 15, [{ date: '2026-07-02', quantities: { A: 10 } }]);
    expect(v.verifiedFrom).toBe('2026-07-01');
    expect(v.mismatches).toEqual([]);
  });

  it('끝점이 다르면 어느 구간도 확정하지 않는다', () => {
    const v = verifyHistory('A', hist, 14, []);
    expect(v.verifiedFrom).toBeNull();
    expect(v.mismatches).toHaveLength(1);
  });

  it('가장 늦은 스냅샷 불일치 다음 날부터 확정', () => {
    const v = verifyHistory('A', hist, 15, [{ date: '2026-07-02', quantities: { A: 99 } }]);
    expect(v.verifiedFrom).toBe('2026-07-03');
    expect(v.mismatches[0]).toContain('2026-07-02');
  });

  it('스냅샷이 장 전후 어느 쪽에 찍혀도(당일·전일 마감 수량) 맞으면 통과', () => {
    const v = verifyHistory('A', hist, 15, [{ date: '2026-07-03', quantities: { A: 10 } }]);
    expect(v.verifiedFrom).toBe('2026-07-01');
  });
});
