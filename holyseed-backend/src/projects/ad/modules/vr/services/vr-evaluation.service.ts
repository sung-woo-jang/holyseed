import { Injectable } from '@nestjs/common';
import { TossClientService } from '@shared/toss/toss-client.service';
import { TossPriceHubService } from '@shared/toss/toss-price-hub.service';

export interface EvaluationPrice {
  price: number;
  /** 종가 기준일(CLOSE) — 현재가(LIVE)면 null */
  date: string | null;
  source: 'CLOSE' | 'LIVE';
}

const CANDLE_TTL_MS = 5 * 60_000;

/** 실력공식의 마지막 평가금(E)에 쓸 TQQQ 가격 — 종료일 종가가 확정됐으면 종가, 아직이면 현재가(미리보기용) */
@Injectable()
export class VrEvaluationService {
  private candleCache: { closes: Map<string, number>; at: number } | null = null;

  constructor(
    private readonly toss: TossClientService,
    private readonly hub: TossPriceHubService,
  ) {}

  async resolvePrice(cycleEndDate: string, now: Date = new Date()): Promise<EvaluationPrice> {
    if (now.getTime() >= closeConfirmedAt(cycleEndDate)) {
      const close = await this.closeOnOrBefore(cycleEndDate);
      if (close) return { price: close.price, date: close.date, source: 'CLOSE' };
    }
    const live = await this.hub.getPrice('TQQQ');
    return { price: live.price, date: null, source: 'LIVE' };
  }

  private async closeOnOrBefore(date: string): Promise<{ price: number; date: string } | null> {
    if (!this.candleCache || Date.now() - this.candleCache.at > CANDLE_TTL_MS) {
      const res = await this.toss.getCandles('TQQQ', '1d', 60);
      this.candleCache = {
        closes: new Map(res.candles.map((c) => [c.timestamp.slice(0, 10), Number(c.closePrice)])),
        at: Date.now(),
      };
    }
    const days = [...this.candleCache.closes.keys()].filter((d) => d <= date).sort();
    const last = days[days.length - 1];
    if (!last) return null;
    return { price: this.candleCache.closes.get(last) as number, date: last };
  }
}

/** 종료일 종가 확정 시각 — 다음 날 KST 10:00. 여름·겨울 모두 그날 애프터마켓이 끝난 뒤다 */
function closeConfirmedAt(endDate: string): number {
  return Date.parse(`${endDate}T10:00:00+09:00`) + 86_400_000;
}
