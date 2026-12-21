import { BadRequestException } from '@nestjs/common';
import {
  holdingSnapshot,
  InvestDiaryService,
  normalizeKeywords,
  summarizeDay,
  toCandleRows,
} from './invest-diary.service';

const candle = (date: string, close: number, volume = '1000') => ({
  timestamp: `${date}T13:00:00.000+09:00`,
  openPrice: String(close - 1),
  highPrice: String(close + 2),
  lowPrice: String(close - 2),
  closePrice: String(close),
  volume,
});

describe('toCandleRows', () => {
  it('날짜 오름차순으로 정렬하고 전일 종가·등락률을 계산한다', () => {
    const rows = toCandleRows([candle('2026-12-04', 110), candle('2026-12-03', 100)], '2026-12-05');
    expect(rows.map((r) => r.date)).toEqual(['2026-12-03', '2026-12-04']);
    expect(rows[0].prevClose).toBeNull();
    expect(rows[1].prevClose).toBe(100);
    expect(rows[1].changeRate).toBe(10);
  });

  it('오늘(KST) 이후 날짜는 아직 안 끝난 봉이라 뺀다', () => {
    const rows = toCandleRows([candle('2026-12-04', 100), candle('2026-12-05', 105)], '2026-12-05');
    expect(rows.map((r) => r.date)).toEqual(['2026-12-04']);
  });

  it('같은 날짜가 두 번 오면 한 행만 남는다', () => {
    expect(toCandleRows([candle('2026-12-04', 100), candle('2026-12-04', 101)], '2026-12-05')).toHaveLength(1);
  });
});

describe('holdingSnapshot', () => {
  it('종가 기준으로 평가액·손익을 다시 계산한다', () => {
    const h: any = { quantity: '10', averagePurchasePrice: '80', lastPrice: '999' };
    expect(holdingSnapshot(h, 100)).toEqual({
      quantity: 10,
      avgPrice: 80,
      marketValue: 1000,
      profitLoss: 200,
      profitRate: 25,
    });
  });
});

describe('summarizeDay', () => {
  const q = (symbol: string, close: number, prevClose: number | null, quantity: number | null): any => ({
    symbol,
    close,
    prevClose,
    quantity,
    changeRate: prevClose ? (close / prevClose - 1) * 100 : null,
    marketValue: quantity === null ? null : quantity * close,
  });

  it('보유 종목만 합산해 총 평가액·일간 손익을 낸다', () => {
    const s = summarizeDay('2026-12-04', [q('A', 110, 100, 10), q('B', 50, 50, 0), q('C', 20, 10, null)], null);
    expect(s.totalValue).toBe(1100);
    expect(s.dailyPnl).toBe(100);
    expect(s.dailyPnlRate).toBe(10);
    expect(s.hasEntry).toBe(false);
  });

  it('보유 정보가 없으면(백필 행) 합계는 null', () => {
    const s = summarizeDay('2026-12-04', [q('A', 110, 100, null)], null);
    expect(s.totalValue).toBeNull();
    expect(s.dailyPnl).toBeNull();
  });

  it('글이나 사진이 있어야 일기로 친다', () => {
    const empty: any = { content: null, photos: [] };
    expect(summarizeDay('d', [], empty).hasEntry).toBe(false);
    expect(summarizeDay('d', [], { content: '메모', photos: [] } as any).hasEntry).toBe(true);
    expect(summarizeDay('d', [], { content: null, photos: ['u'] } as any).hasEntry).toBe(true);
  });

  it('키워드만 있어도 일기로 치고 응답에 키워드를 싣는다', () => {
    const s = summarizeDay('d', [], { content: null, photos: [], keywords: ['반도체'] } as any);
    expect(s.hasEntry).toBe(true);
    expect(s.keywords).toEqual(['반도체']);
    expect(summarizeDay('d', [], null).keywords).toEqual([]);
  });
});

describe('normalizeKeywords', () => {
  it('공백·맨 앞 #을 정리하고 빈 값은 버린다', () => {
    expect(normalizeKeywords(['  반도체 ', '#FOMC', '# 금리  인하', '', '   ', '#'])).toEqual([
      '반도체',
      'FOMC',
      '금리 인하',
    ]);
  });

  it('대소문자 무시로 중복을 지우고 처음 표기·순서를 남긴다', () => {
    expect(normalizeKeywords(['TQQQ', '반도체', 'tqqq', ' 반도체'])).toEqual(['TQQQ', '반도체']);
  });

  it('30자 초과·20개 초과는 400', () => {
    expect(() => normalizeKeywords(['가'.repeat(31)])).toThrow(BadRequestException);
    expect(normalizeKeywords(['가'.repeat(30)])).toHaveLength(1);
    expect(() => normalizeKeywords(Array.from({ length: 21 }, (_, i) => `k${i}`))).toThrow(BadRequestException);
    // 중복을 지운 뒤 20개 이하면 통과
    expect(normalizeKeywords([...Array.from({ length: 20 }, (_, i) => `k${i}`), 'K0'])).toHaveLength(20);
  });
});

describe('InvestDiaryService.saveEntry', () => {
  const make = (existing: any = null) => {
    const saved: any[] = [];
    const entryRepo: any = {
      findOne: jest.fn().mockResolvedValue(existing),
      create: (v: any) => ({ ...v }),
      save: jest.fn(async (v: any) => {
        saved.push({ ...v });
        return v;
      }),
    };
    return { service: new InvestDiaryService({} as any, entryRepo, {} as any, {} as any, {} as any), saved };
  };

  it('미래 날짜는 거부', async () => {
    const { service } = make();
    await expect(service.saveEntry({ date: '2999-01-01', content: 'x' })).rejects.toThrow(BadRequestException);
  });

  it('생략한 필드는 그대로, 빈 문자열은 본문을 비운다', async () => {
    const { service, saved } = make({ date: '2026-01-02', content: '기존', photos: ['a'] });
    await service.saveEntry({ date: '2026-01-02', photos: ['a', 'b'] });
    expect(saved[0]).toMatchObject({ content: '기존', photos: ['a', 'b'] });
    await service.saveEntry({ date: '2026-01-02', content: '  ' });
    expect(saved[1].content).toBeNull();
  });

  it('keywords: 생략하면 유지, 주면 정리해서 교체, 빈 배열이면 비움', async () => {
    const { service, saved } = make({ date: '2026-01-02', content: '기존', photos: [], keywords: ['반도체'] });
    await service.saveEntry({ date: '2026-01-02', content: '새 글' });
    expect(saved[0].keywords).toEqual(['반도체']);
    await service.saveEntry({ date: '2026-01-02', keywords: [' #FOMC', 'fomc', '금리'] });
    expect(saved[1].keywords).toEqual(['FOMC', '금리']);
    await service.saveEntry({ date: '2026-01-02', keywords: [] });
    expect(saved[2].keywords).toEqual([]);
  });
});
