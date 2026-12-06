import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TossClientService } from '@shared/toss/toss-client.service';
import { LaofusAccountSnapshot } from '../../../laofus/entities/account-snapshot.entity';
import { LaofusLedgerEntry } from '../../../laofus/entities/ledger-entry.entity';
import { LaofusTrade } from '../../../laofus/entities/trade.entity';
import { SpacexEntry } from '../spacex/entities';
import { VrFill, VrFillKind } from '../vr/entities';
import { InvestQuote } from './entities';
import { InvestDiaryService, kstDate, toCandleRows, type CandleRow } from './invest-diary.service';
import {
  replayHoldings,
  usTradeDate,
  verifyHistory,
  type HoldingEvent,
  type SnapshotPoint,
  type VerifyResult,
} from './holding-history';

const TRADE_CATEGORIES = new Set(['매수', '매도', '이벤트입고', '분할입고', '분할출고']);
const VR_SYMBOL = 'TQQQ';
export const HISTORY_DEFAULT_SINCE = '2026-07-01';
const AVG_TOLERANCE = 0.005;

export interface HistorySymbolReport extends VerifyResult {
  symbol: string;
  candleDays: number;
  from: string | null;
  to: string | null;
  events: number;
  finalQuantity: number | null;
  currentQuantity: number;
  finalAvgPrice: number | null;
  tossAvgPrice: number;
  /** 끝점 평단이 토스 평단과 0.5% 안으로 같다 — 같아야 평단·손익을 저장한다 */
  avgTrusted: boolean;
  saved: number;
}

export interface HistoryReport {
  since: string;
  applied: boolean;
  ledgerThrough: string | null;
  sources: { ledger: number; laofusTrades: number; vrFills: number; spacexEntries: number };
  unmatchedLedgerNames: string[];
  skippedEntries: string[];
  symbols: HistorySymbolReport[];
}

const num = (v: string | number | null | undefined) => Number(v ?? 0);
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * 과거 보유 이력 소급 — 원장(~마지막 갱신일) + 그 뒤 라오어·VR·모으기 거래로 일별 수량·평단을 복원하고,
 * 현재 토스 보유·`account_snapshots`와 대조해 **어긋남이 없다고 확인된 구간에만** 저장한다.
 * apply=false(기본)는 아무것도 저장하지 않는 미리보기다.
 */
@Injectable()
export class InvestHistoryService {
  private readonly logger = new Logger(InvestHistoryService.name);

  constructor(
    @InjectRepository(InvestQuote) private readonly quoteRepo: Repository<InvestQuote>,
    @InjectRepository(LaofusLedgerEntry) private readonly ledgerRepo: Repository<LaofusLedgerEntry>,
    @InjectRepository(LaofusTrade) private readonly tradeRepo: Repository<LaofusTrade>,
    @InjectRepository(VrFill) private readonly vrRepo: Repository<VrFill>,
    @InjectRepository(SpacexEntry) private readonly spacexRepo: Repository<SpacexEntry>,
    @InjectRepository(LaofusAccountSnapshot) private readonly snapRepo: Repository<LaofusAccountSnapshot>,
    private readonly diary: InvestDiaryService,
    private readonly toss: TossClientService,
  ) {}

  async run(dto: { since?: string; apply?: boolean }): Promise<HistoryReport> {
    const since = dto.since ?? HISTORY_DEFAULT_SINCE;
    const apply = dto.apply === true;
    const settings = await this.diary.getSettingRow();
    const holdings = (await this.toss.getHoldingsAll()).items.filter(
      (h) => num(h.quantity) > 0 && !settings.excludedSymbols.includes(h.symbol),
    );
    const symbols = new Set(holdings.map((h) => h.symbol));
    const symbolOf = (code: string | null, name: string | null): string | null => {
      if (code && symbols.has(code)) return code;
      const n = (name ?? '').trim();
      return holdings.find((h) => h.name.trim() === n)?.symbol ?? null;
    };

    // ── 이벤트 모으기
    const events: HoldingEvent[] = [];
    const unmatched = new Set<string>();
    const ledgerRows = (await this.ledgerRepo.find()).filter(
      (r) => r.currency === 'USD' && TRADE_CATEGORIES.has(r.category),
    );
    let ledgerSources = 0;
    for (const r of ledgerRows) {
      const symbol = symbolOf(r.stockCode, r.stockName);
      if (!symbol) {
        if (r.stockName) unmatched.add(r.stockName);
        continue;
      }
      const q = num(r.quantityDelta);
      const seq = Number(/-(\d+)$/.exec(r.ledgerId)?.[1] ?? 0);
      // 같은 시각이면 원장ID 번호가 큰 쪽이 먼저(토스는 최신순으로 번호를 매긴다)
      const order = new Date(r.occurredAt).getTime() * 1000 - Math.min(seq, 999);
      const date = usTradeDate(new Date(r.occurredAt));
      if (r.category === '매수')
        events.push({ symbol, date, kind: 'BUY', quantity: q, cash: -num(r.cashDelta), order });
      else if (r.category === '매도')
        events.push({ symbol, date, kind: 'SELL', quantity: -q, cash: num(r.cashDelta), order });
      else events.push({ symbol, date, kind: 'ADJ', quantity: q, cash: 0, order });
      ledgerSources++;
    }
    const allLedger = await this.ledgerRepo.find({ order: { occurredAt: 'DESC' }, take: 1 });
    const ledgerThrough = allLedger[0] ? usTradeDate(new Date(allLedger[0].occurredAt)) : null;

    let laofusSources = 0;
    let vrSources = 0;
    let spacexSources = 0;
    const skipped: string[] = [];
    if (ledgerThrough) {
      const trades = await this.tradeRepo
        .createQueryBuilder('t')
        .innerJoinAndSelect('t.cycle', 'c')
        .where('t.date > :d', { d: ledgerThrough })
        .getMany();
      for (const t of trades) {
        if (!symbols.has(t.cycle.symbol)) continue;
        const sell = t.side.toUpperCase().startsWith('S');
        events.push({
          symbol: t.cycle.symbol,
          date: t.date,
          kind: sell ? 'SELL' : 'BUY',
          quantity: Math.abs(num(t.quantity)),
          cash: Math.abs(num(t.amount)),
          order: t.id,
        });
        laofusSources++;
      }
      if (symbols.has(VR_SYMBOL)) {
        const fills = await this.vrRepo
          .createQueryBuilder('f')
          .where('f.fill_date > :d', { d: ledgerThrough })
          .getMany();
        for (const f of fills) {
          if (f.kind === VrFillKind.DEPOSIT) continue;
          events.push({
            symbol: VR_SYMBOL,
            date: f.fillDate,
            kind: f.kind === VrFillKind.SELL ? 'SELL' : 'BUY',
            quantity: Math.abs(f.quantity),
            cash: Math.abs(f.amount),
            order: f.id,
          });
          vrSources++;
        }
      }
      const entries = await this.spacexRepo
        .createQueryBuilder('e')
        .where('e.date > :d', { d: ledgerThrough })
        .getMany();
      for (const e of entries) {
        if (!symbols.has(e.symbol)) continue;
        if (e.quantity === null) {
          skipped.push(`${e.date} ${e.symbol} 수량 없는 기록(${e.amount}$) — 반영 못 함`);
          continue;
        }
        const sell = e.amount < 0;
        events.push({
          symbol: e.symbol,
          date: e.date,
          kind: sell ? 'SELL' : 'BUY',
          quantity: Math.abs(e.quantity),
          cash: Math.abs(e.amount),
          order: e.id,
        });
        spacexSources++;
      }
    }

    // ── 일봉
    const today = kstDate();
    const candlesBySymbol = new Map<string, CandleRow[]>();
    for (const h of holdings) {
      const res = await this.toss.getCandles(h.symbol, '1d', 200);
      candlesBySymbol.set(h.symbol, toCandleRows(res.candles, today));
    }
    const allDates = [
      ...new Set([...candlesBySymbol.values()].flatMap((rows) => rows.map((r) => r.date)).filter((d) => d >= since)),
    ].sort();
    const history = replayHoldings(events, allDates);

    // ── 대조
    const snaps: SnapshotPoint[] = (
      await this.snapRepo.createQueryBuilder('s').where('s.date >= :d', { d: since }).getMany()
    ).map((s) => ({
      date: s.date,
      quantities: Object.fromEntries((s.holdingsJson ?? []).map((h) => [h.symbol, h.quantity])),
    }));

    const reports: HistorySymbolReport[] = [];
    for (const h of holdings) {
      const rows = (candlesBySymbol.get(h.symbol) ?? []).filter((r) => r.date >= since);
      const v = verifyHistory(h.symbol, history, num(h.quantity), snaps);
      const last = allDates[allDates.length - 1];
      const fin = last ? history.get(last)?.get(h.symbol) : undefined;
      const tossAvg = num(h.averagePurchasePrice);
      const avgTrusted = !!fin?.avgPrice && tossAvg > 0 && Math.abs(fin.avgPrice / tossAvg - 1) < AVG_TOLERANCE;
      const report: HistorySymbolReport = {
        ...v,
        symbol: h.symbol,
        candleDays: rows.length,
        from: rows[0]?.date ?? null,
        to: rows[rows.length - 1]?.date ?? null,
        events: events.filter((e) => e.symbol === h.symbol).length,
        finalQuantity: fin ? round(fin.quantity, 6) : null,
        currentQuantity: num(h.quantity),
        finalAvgPrice: fin?.avgPrice ? round(fin.avgPrice, 4) : null,
        tossAvgPrice: tossAvg,
        avgTrusted,
        saved: 0,
      };
      if (apply) report.saved = await this.save(h.symbol, h.name, rows, history, report);
      reports.push(report);
    }

    return {
      since,
      applied: apply,
      ledgerThrough,
      sources: { ledger: ledgerSources, laofusTrades: laofusSources, vrFills: vrSources, spacexEntries: spacexSources },
      unmatchedLedgerNames: [...unmatched].sort(),
      skippedEntries: skipped,
      symbols: reports,
    };
  }

  /** 시세는 항상 저장하고, 보유 수량·평단은 확인된 구간(verifiedFrom~)에만 붙인다. 라이브로 이미 채운 행의 보유 정보는 건드리지 않는다 */
  private async save(
    symbol: string,
    name: string,
    rows: CandleRow[],
    history: ReturnType<typeof replayHoldings>,
    report: HistorySymbolReport,
  ): Promise<number> {
    let saved = 0;
    for (const r of rows) {
      const live = await this.quoteRepo.findOne({ where: { date: r.date, symbol } });
      const hasLiveHolding = !!live && live.quantity !== null;
      const base = {
        name,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
        prevClose: r.prevClose,
        changeRate: r.changeRate,
      };
      const verified = report.verifiedFrom !== null && r.date >= report.verifiedFrom;
      const pos = history.get(r.date)?.get(symbol);
      if (!verified || hasLiveHolding || !pos) {
        await this.diary.upsertQuote(r.date, symbol, base);
        saved++;
        continue;
      }
      const marketValue = round(pos.quantity * r.close, 4);
      const withAvg = report.avgTrusted && pos.avgPrice !== null;
      await this.diary.upsertQuote(r.date, symbol, {
        ...base,
        quantity: round(pos.quantity, 6),
        avgPrice: withAvg ? round(pos.avgPrice as number, 4) : null,
        marketValue,
        profitLoss: withAvg ? round((r.close - (pos.avgPrice as number)) * pos.quantity, 4) : null,
        profitRate: withAvg ? round((r.close / (pos.avgPrice as number) - 1) * 100, 4) : null,
      });
      saved++;
    }
    this.logger.log(`${symbol} 소급 저장 ${saved}건 (확정 구간 ${report.verifiedFrom ?? '없음'}~)`);
    return saved;
  }
}
