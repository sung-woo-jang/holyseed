import { VrEvaluationService } from './vr-evaluation.service';

function make(candles: Array<{ timestamp: string; closePrice: string }>, live = 70) {
  const toss = { getCandles: jest.fn().mockResolvedValue({ candles, nextBefore: null }) };
  const hub = { getPrice: jest.fn().mockResolvedValue({ price: live }) };
  const svc = new VrEvaluationService(toss as never, hub as never);
  return { svc, toss, hub };
}

const candles = [
  { timestamp: '2026-09-24T20:00:00Z', closePrice: '66.10' },
  { timestamp: '2026-09-25T20:00:00Z', closePrice: '67.40' },
  { timestamp: '2026-09-28T20:00:00Z', closePrice: '68.90' },
];

describe('VrEvaluationService.resolvePrice', () => {
  it('종료 다음 날 KST 10:00부터 종료일 종가를 쓴다', async () => {
    const { svc, hub } = make(candles);
    const r = await svc.resolvePrice('2026-09-25', new Date('2026-09-26T10:00:00+09:00'));
    expect(r).toEqual({ price: 67.4, date: '2026-09-25', source: 'CLOSE' });
    expect(hub.getPrice).not.toHaveBeenCalled();
  });

  it('종료일이 휴장이면 그 이전 마지막 거래일 종가를 쓴다', async () => {
    const { svc } = make(candles);
    const r = await svc.resolvePrice('2026-09-27', new Date('2026-09-29T10:00:00+09:00'));
    expect(r.date).toBe('2026-09-25');
  });

  it('종가 확정 전에는 현재가를 쓴다', async () => {
    const { svc, toss } = make(candles, 71.5);
    expect((await svc.resolvePrice('2026-09-25', new Date('2026-09-25T23:00:00+09:00'))).source).toBe('LIVE');
    expect((await svc.resolvePrice('2026-09-25', new Date('2026-09-26T09:59:00+09:00'))).price).toBe(71.5);
    expect(toss.getCandles).not.toHaveBeenCalled();
  });

  it('일봉에 해당 날짜 이전 데이터가 없으면 현재가로 대체한다', async () => {
    const { svc } = make(candles, 72);
    expect((await svc.resolvePrice('2026-08-01', new Date('2026-09-28T12:00:00+09:00'))).source).toBe('LIVE');
  });
});
