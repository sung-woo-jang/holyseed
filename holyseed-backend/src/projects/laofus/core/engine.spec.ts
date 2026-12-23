import {
  applyFill,
  capBuyPrice,
  capSellPrice,
  computeBuyLocLegs,
  computeCycleStartLegs,
  sortForReconcile,
  tAfterFullSell,
  worstCaseLocSpend,
  ImuState,
} from './engine';

describe('가격 괴리 보정', () => {
  it('매수가는 기준가 +20%로 내리기만 한다', () => {
    expect(capBuyPrice(105, 100)).toEqual({ price: 105, capped: false });
    expect(capBuyPrice(121.82, 101)).toEqual({ price: 121.2, capped: true });
    // 별지점이 현재가보다 한참 낮아도 올리지 않는다 — 올리면 별지점보다 비싸게 산다
    expect(capBuyPrice(84.48, 115)).toEqual({ price: 84.48, capped: false });
  });

  it('매도가는 기준가 −20%로 올리기만 한다', () => {
    expect(capSellPrice(70, 100)).toEqual({ price: 80, capped: true });
    // 별지점이 현재가보다 한참 높아도 내리지 않는다 — 내리면 별지점보다 싸게 판다
    expect(capSellPrice(50, 39.65)).toEqual({ price: 50, capped: false });
  });
});

describe('computeCycleStartLegs — 방법론 첫 매수표', () => {
  // 문서 큰수 51.44 = 전일 종가 46.76 × 1.1
  const legs = computeCycleStartLegs(617.89, 46.764);

  it('큰수 12주 + 분할 1주씩', () => {
    expect(legs[0]).toMatchObject({ price: 51.44, quantity: 12, ladder: false });
    const doc = [47.53, 44.13, 41.19, 38.61];
    legs.slice(1).forEach((l, i) => {
      expect(l.quantity).toBe(1);
      expect(Math.abs(l.price - doc[i])).toBeLessThanOrEqual(0.011);
    });
  });

  it('종가 44면 14주(문서 예시), 전일 종가 −20% 아래 단은 걸지 않는다', () => {
    expect(legs.reduce((a, l) => a + (l.price >= 44 ? l.quantity : 0), 0)).toBe(14);
    expect(Math.min(...legs.map((l) => l.price))).toBeGreaterThanOrEqual(37.41);
  });

  it('1회매수금으로 1주도 못 사면 큰수 1주는 건다', () => {
    expect(computeCycleStartLegs(50, 100)[0]).toMatchObject({ price: 110, quantity: 1 });
  });
});

describe('computeBuyLocLegs — 1회매수금 ÷ 종가 규칙', () => {
  // 2026-10-15 실제 상태: 1회매수금 = 4218.99 / (20 - 9.875) = 416.69
  const firstHalf: ImuState = { cycle: 2, T: 9.875, quantity: 20, avgPrice: 140.717, cash: 4218.99, principal: 7000 };
  // 후반전 가정: 1회매수금 = 3800 / (20 - 12.875) = 533.33, 별지점 = 125 × (1 - 5.75%) = 117.81
  const secondHalf: ImuState = { cycle: 2, T: 12.875, quantity: 30, avgPrice: 125, cash: 3800, principal: 7000 };

  it('전반전: 별지점 1주·평단 1주 뒤에 1회매수금÷주수 가격으로 분할 1주씩', () => {
    const legs = computeBuyLocLegs(firstHalf);
    expect(legs.slice(0, 5)).toEqual([
      { price: 141.06, quantity: 1, halfStep: true, ladder: false },
      { price: 140.717, quantity: 1, halfStep: true, ladder: false },
      { price: 138.9, quantity: 1, halfStep: false, ladder: true },
      { price: 104.17, quantity: 1, halfStep: false, ladder: true },
      { price: 83.34, quantity: 1, halfStep: false, ladder: true },
    ]);
    expect(legs).toHaveLength(2 + 8);
  });

  it('후반전: 별지점 전액 leg 수량은 floor(1회매수금÷별지점가), 그 아래 분할', () => {
    const legs = computeBuyLocLegs(secondHalf);
    expect(legs[0]).toEqual({ price: 117.8, quantity: 4, halfStep: false, ladder: false });
    expect(legs[1]).toEqual({ price: 106.67, quantity: 1, halfStep: false, ladder: true });
    expect(legs[2]).toEqual({ price: 88.89, quantity: 1, halfStep: false, ladder: true });
  });

  it('현재가를 주면 -20% 아래 분할 단은 걸지 않는다', () => {
    // 기준가 103.99 → 하한 83.19: 83.34(5번째)까지만, 69.45(6번째)부터 제외
    const ladder = computeBuyLocLegs(firstHalf, 103.99).filter((l) => l.ladder);
    // 큰수(+20%) 124.79보다 비싼 138.9 단은 평단 leg에 합쳐진다
    expect(ladder.map((l) => l.price)).toEqual([104.17, 83.34]);
  });

  it('큰수 매수: 큰수보다 비싼 단의 수량을 합치고 그 아래로 1주씩 (<큰수 매수> 문서 예시: $33.33에 30개)', () => {
    // 문서 표: ★ $41.34 × 12, 평단 $39.71 × 13, 분할 $38.46 …
    const s: ImuState = { cycle: 1, T: 7.935, quantity: 280, avgPrice: 39.71, cash: 12065, principal: 20000 };
    expect(computeBuyLocLegs(s).map((l) => [l.price, l.quantity])).toEqual(
      expect.arrayContaining([
        [41.34, 12],
        [39.71, 13],
        [38.46, 1],
        [33.33, 1],
      ]),
    );
    const ref = 33.33 / 1.2;
    const legs = computeBuyLocLegs(s, ref).map((l) => ({ ...l, price: capBuyPrice(l.price, ref).price }));
    expect(legs.filter((l) => l.price === 33.33).reduce((a, l) => a + l.quantity, 0)).toBe(30);
    expect(legs.filter((l) => l.ladder).map((l) => [l.price, l.quantity])).toEqual(
      [32.26, 31.25, 30.3, 29.41, 28.57, 27.78, 27.03, 26.32].map((p) => [p, 1]),
    );
  });

  it('큰수 매수: 급락해도 종가마다 1회매수금만큼 사고 넘겨 쓰지 않는다 (2026-12-23 실제 상태)', () => {
    const s: ImuState = { cycle: 2, T: 18.875, quantity: 72, avgPrice: 89.1143, cash: 617.11, principal: 7000 };
    const amount = 548.54;
    const legs = computeBuyLocLegs(s, 38.87).map((l) => ({ ...l, price: capBuyPrice(l.price, 38.87).price }));
    for (const close of [46.64, 45, 38, 34, 32, 31.1]) {
      const qty = legs.filter((l) => l.price >= close).reduce((a, l) => a + l.quantity, 0);
      expect({ close, qty }).toEqual({ close, qty: Math.floor(amount / close) });
    }
  });

  it('분할 leg는 모두 별지점·평단 leg보다 아래 가격', () => {
    for (const s of [firstHalf, secondHalf]) {
      const legs = computeBuyLocLegs(s);
      const baseMin = Math.min(...legs.filter((l) => !l.ladder).map((l) => l.price));
      for (const l of legs.filter((x) => x.ladder)) expect(l.price).toBeLessThan(baseMin);
    }
  });

  it('종가 p에서 체결 주 수는 floor(1회매수금÷p)이고 쓰는 돈은 1회매수금 이하', () => {
    for (const s of [firstHalf, secondHalf]) {
      const oneBuy = Math.round((s.cash / (20 - s.T)) * 100) / 100;
      const legs = computeBuyLocLegs(s);
      const buyStar = legs[0].price;
      const avg = s.T < 10 ? legs[1].price : buyStar;
      const lowestBase = Math.min(buyStar, avg);
      for (let p = 90; p <= lowestBase; p += 0.5) {
        const shares = legs.reduce((a, l) => a + (l.price >= p ? l.quantity : 0), 0);
        expect(shares).toBe(Math.floor(oneBuy / p));
        expect(shares * p).toBeLessThanOrEqual(oneBuy + 1e-9);
      }
    }
  });

  it('잔금이 0 이하여도 기본 leg는 최소 1주 유지하고 분할은 걸지 않는다', () => {
    const broke: ImuState = { ...firstHalf, cash: -50 };
    const legs = computeBuyLocLegs(broke);
    expect(legs.every((l) => !l.ladder)).toBe(true);
    expect(legs.every((l) => l.quantity >= 1)).toBe(true);
  });

  it('T=0 사이클 시작과 리버스모드는 이 함수 대상이 아니다', () => {
    expect(computeBuyLocLegs({ ...firstHalf, T: 0 })).toEqual([]);
    expect(computeBuyLocLegs({ ...firstHalf, T: 19.5 })).toEqual([]);
  });
});

describe('worstCaseLocSpend', () => {
  it('종가 후보마다 한도가 이상 leg 수량 합×가격 중 최댓값', () => {
    const legs = [
      { orderPrice: 124.79, quantity: 1 },
      { orderPrice: 124.79, quantity: 1 },
      { orderPrice: 124.79, quantity: 1 },
      { orderPrice: 104.17, quantity: 1 },
    ];
    expect(worstCaseLocSpend(legs)).toBe(416.68);
  });

  it('기존 2-leg(분할 없음)는 한도가×수량 합과 같다', () => {
    expect(
      worstCaseLocSpend([
        { orderPrice: 124.79, quantity: 1 },
        { orderPrice: 124.79, quantity: 1 },
      ]),
    ).toBe(249.58);
    expect(
      worstCaseLocSpend([
        { orderPrice: 80, quantity: 1 },
        { orderPrice: 70, quantity: 2 },
      ]),
    ).toBe(210);
  });
});

describe('전량매도(3/4) 체결 — 쿼터 물량이 남으면 사이클을 이어간다', () => {
  const s: ImuState = { cycle: 2, T: 17.875, quantity: 59, avgPrice: 100.2792, cash: 1116.86, principal: 7000 };
  const fullSell = (from: ImuState, filled = 45) =>
    applyFill(
      from,
      { action: 'SELL', quantity: 45, kind: '전량매도', tAfter: tAfterFullSell(from.T, filled, 45) },
      { quantity: filled, price: 120.34, amount: filled * 120.34 },
    );

  it('전량매도만 체결되면 T×0.25, 14주로 계속', () => {
    const r = fullSell(s);
    expect(r).toMatchObject({ T: 4.4688, quantity: 14, avgPrice: 100.2792, cash: 6532.16 });
  });

  it('이어서 1회치 LOC 매수가 체결되면 ×0.25 + 1, 평단은 남은 14주 기준', () => {
    const a = fullSell(s);
    const r = applyFill(
      a,
      { action: 'BUY', amountUsd: 320, kind: '전액', tAfter: a.T + 1 },
      { quantity: 4, price: 80, amount: 320 },
    );
    expect(r.T).toBeCloseTo(5.4688, 4);
    expect(r.quantity).toBe(18);
    expect(r.avgPrice).toBeCloseTo((100.2792 * 14 + 320) / 18, 3);
  });

  it('쿼터매도까지 체결되면 보유 0, T 0', () => {
    const a = fullSell(s);
    const r = applyFill(
      a,
      { action: 'SELL', quantity: 14, kind: '쿼터매도', tAfter: a.T * 0.75 },
      { quantity: 14, price: 121, amount: 1694 },
    );
    expect(r).toMatchObject({ T: 0, quantity: 0 });
  });

  it('일부만 체결되면 체결 비율만큼 T를 줄인다', () => {
    expect(tAfterFullSell(16, 15, 45)).toBe(12);
    expect(fullSell(s, 15).quantity).toBe(44);
  });

  it('1주 미만 자투리만 남으면 T 0, 수량은 유지', () => {
    expect(fullSell({ ...s, quantity: 45.5 })).toMatchObject({ T: 0, quantity: 0.5 });
  });
});

describe('sortForReconcile', () => {
  it('같은 날은 전량매도 먼저, 날짜가 다르면 접수 순서', () => {
    const rows = [
      { id: 1, clientOrderId: 'imu-20261221-b1', kind: '전액' },
      { id: 2, clientOrderId: 'imu-20261222-b1', kind: '전액' },
      { id: 3, clientOrderId: 'imu-20261222-b2', kind: '분할' },
      { id: 4, clientOrderId: 'imu-20261222-s1', kind: '쿼터매도' },
      { id: 5, clientOrderId: 'imu-20261222-s2', kind: '전량매도' },
    ];
    expect(sortForReconcile(rows).map((r) => r.id)).toEqual([1, 5, 2, 3, 4]);
  });
});
