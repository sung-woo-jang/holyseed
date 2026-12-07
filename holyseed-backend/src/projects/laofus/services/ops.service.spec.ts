import { computeCycleProfit, computeStartCash, minPrincipalFor, phaseOf } from './ops.service';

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
