import {
  computeReverseLegs,
  isExhausted,
  reverseStarPrice,
  reverseTAfterBuy,
  reverseTAfterFill,
  reverseTAfterSell,
  shouldExitReverse,
} from './reverse';

describe('리버스모드 (20분할)', () => {
  it('T가 19를 넘으면 소진', () => {
    expect(isExhausted(19)).toBe(false);
    expect(isExhausted(19.0001)).toBe(true);
    expect(isExhausted(19.875)).toBe(true);
  });

  it('별지점 = 직전 5거래일 종가 평균, 5개 미만이면 null', () => {
    expect(reverseStarPrice([10, 20, 30, 40, 50, 999])).toBe(30);
    expect(reverseStarPrice([10, 20, 30, 40])).toBeNull();
    expect(reverseStarPrice([10, 20, NaN, 30, 40, 50])).toBe(30);
  });

  it('T 공식: 매도 ×0.9, 매수 T + (20 − T) × 0.25, 분할은 그대로', () => {
    expect(reverseTAfterSell(19.875)).toBe(17.8875);
    expect(reverseTAfterBuy(17.8875)).toBe(18.4156);
    expect(reverseTAfterFill('리버스분할', 18)).toBe(18);
    expect(reverseTAfterFill('리버스첫매도', 20)).toBe(18);
  });

  it('복귀: 종가가 평단 × 0.8보다 클 때만', () => {
    expect(shouldExitReverse(32, 40)).toBe(false);
    expect(shouldExitReverse(32.01, 40)).toBe(true);
  });

  it('첫날: 보유 ÷ 10을 기준가 × 0.8에 매도, 매수 없음 (방법론 예: 200주 → 20주)', () => {
    const r = computeReverseLegs(
      { T: 19.9, quantity: 200, avgPrice: 60, cash: 400 },
      { firstSold: false, refPrice: 50, star: 0 },
    );
    expect(r.sell).toEqual([{ price: 40, quantity: 20, kind: '리버스첫매도' }]);
    expect(r.buy).toEqual([]);
    // 내림: 198주 → 19주
    expect(
      computeReverseLegs({ T: 20, quantity: 198, avgPrice: 60, cash: 0 }, { firstSold: false, refPrice: 50, star: 0 })
        .sell[0]?.quantity,
    ).toBe(19);
  });

  it('둘째 날부터: 별지점 위 매도 ÷ 10, 잔금 ÷ 4 쿼터매수 + 분할 사다리 (방법론 매수표 예시와 같은 값)', () => {
    // 방법론 예시: 쿼터매수액 $544.47, 별지점 $48.62 → ★ $48.61 × 11주, 분할 $45.37 · $41.88 · $38.89 …
    const r = computeReverseLegs(
      { T: 18, quantity: 180, avgPrice: 70, cash: 2177.88 },
      { firstSold: true, refPrice: 48, star: 48.62 },
    );
    expect(r.sell).toEqual([{ price: 48.62, quantity: 18, kind: '리버스매도' }]);
    expect(r.buy[0]).toEqual({ price: 48.61, quantity: 11, kind: '리버스매수' });
    expect(r.buy.slice(1, 4).map((l) => l.price)).toEqual([45.37, 41.88, 38.89]);
    // 기준가 −20%($38.40) 아래 단은 걸지 않는다
    expect(r.buy.every((l) => l.price >= 38.4)).toBe(true);
    expect(r.buy.filter((l) => l.kind === '리버스분할').every((l) => l.quantity === 1)).toBe(true);
  });

  it('쿼터매수액으로 별지점에서 1주도 못 사면 매수 없음', () => {
    const r = computeReverseLegs(
      { T: 18, quantity: 50, avgPrice: 70, cash: 100 },
      { firstSold: true, refPrice: 45, star: 45 },
    );
    expect(r.buy).toEqual([]);
    expect(r.sell[0]?.quantity).toBe(5);
  });

  it('급락해 별지점이 현재가 +20%보다 비싸면 그 위 단까지 합쳐 건다', () => {
    const r = computeReverseLegs(
      { T: 18, quantity: 180, avgPrice: 90, cash: 2177.88 },
      { firstSold: true, refPrice: 30, star: 48.62 },
    );
    // 쿼터매수액 $544.47 ÷ 큰수 $36 = 15주, 분할은 16번째 주($34.03)부터
    expect(r.buy[0]).toEqual({ price: 48.61, quantity: 15, kind: '리버스매수' });
    expect(r.buy[1]).toEqual({ price: 34.03, quantity: 1, kind: '리버스분할' });
  });
});
