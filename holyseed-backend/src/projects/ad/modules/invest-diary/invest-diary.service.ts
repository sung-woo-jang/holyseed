import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Between, DataSource, FindOptionsWhere, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import { TossCandle, TossClientService, TossHoldingItem } from '@shared/toss/toss-client.service';
import { InvestEntry, InvestQuote, InvestSetting } from './entities';
import { DaysQueryDto, SaveEntryDto, SymbolHistoryDto } from './dto';

export function kstDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(d);
}

export interface CandleRow {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  prevClose: number | null;
  changeRate: number | null;
}

/**
 * 토스 일봉(순서 무관) → 날짜 오름차순 행. 오늘(KST) 이후 날짜는 아직 안 끝난 봉이라 뺀다.
 * 전일 종가·등락률은 바로 앞 일봉 기준(첫 행은 null).
 */
export function toCandleRows(candles: TossCandle[], today: string): CandleRow[] {
  const byDate = new Map<string, TossCandle>();
  for (const c of candles) byDate.set(c.timestamp.slice(0, 10), c);
  const sorted = [...byDate.entries()].filter(([d]) => d < today).sort(([a], [b]) => a.localeCompare(b));
  return sorted.map(([date, c], i) => {
    const close = Number(c.closePrice);
    const prev = i > 0 ? Number(sorted[i - 1][1].closePrice) : null;
    const volume = Number(c.volume);
    return {
      date,
      open: Number(c.openPrice),
      high: Number(c.highPrice),
      low: Number(c.lowPrice),
      close,
      volume: Number.isFinite(volume) ? volume : null,
      prevClose: prev,
      changeRate: prev ? round((close / prev - 1) * 100, 4) : null,
    };
  });
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/** 보유 현황은 종가 기준으로 다시 계산 — 토스의 lastPrice는 수집 시각에 따라 장중 값일 수 있다 */
export function holdingSnapshot(h: TossHoldingItem, close: number) {
  const quantity = Number(h.quantity);
  const avgPrice = Number(h.averagePurchasePrice);
  return {
    quantity,
    avgPrice,
    marketValue: round(quantity * close, 4),
    profitLoss: round((close - avgPrice) * quantity, 4),
    profitRate: avgPrice ? round((close / avgPrice - 1) * 100, 4) : null,
  };
}

export interface DaySummary {
  date: string;
  hasEntry: boolean;
  content: string | null;
  photos: string[];
  quotes: { symbol: string; close: number; changeRate: number | null }[];
  totalValue: number | null;
  dailyPnl: number | null;
  dailyPnlRate: number | null;
}

export function summarizeDay(date: string, quotes: InvestQuote[], entry: InvestEntry | null): DaySummary {
  const held = quotes.filter((q) => q.quantity !== null && q.quantity > 0);
  const totalValue = held.length
    ? round(
        held.reduce((s, q) => s + (q.marketValue ?? 0), 0),
        2,
      )
    : null;
  const withPrev = held.filter((q) => q.prevClose !== null);
  const dailyPnl = withPrev.length
    ? round(
        withPrev.reduce((s, q) => s + (q.close - (q.prevClose as number)) * (q.quantity as number), 0),
        2,
      )
    : null;
  const prevValue = withPrev.reduce((s, q) => s + (q.prevClose as number) * (q.quantity as number), 0);
  return {
    date,
    hasEntry: !!entry && (!!entry.content || entry.photos.length > 0),
    content: entry?.content ?? null,
    photos: entry?.photos ?? [],
    quotes: quotes.map((q) => ({ symbol: q.symbol, close: q.close, changeRate: q.changeRate })),
    totalValue,
    dailyPnl,
    dailyPnlRate: dailyPnl !== null && prevValue ? round((dailyPnl / prevValue) * 100, 4) : null,
  };
}

/**
 * 1 = 2026-12-06 초기화: 과거 채우기를 없애고 일기를 만든 날부터 새로 모으기로 해서,
 * 그 전에 넣어 본 시세·일기를 한 번 비운다.
 */
const RESET_VERSION = 1;

@Injectable()
export class InvestDiaryService implements OnModuleInit {
  private readonly logger = new Logger(InvestDiaryService.name);

  constructor(
    @InjectRepository(InvestQuote) private readonly quoteRepo: Repository<InvestQuote>,
    @InjectRepository(InvestEntry) private readonly entryRepo: Repository<InvestEntry>,
    @InjectRepository(InvestSetting) private readonly settingRepo: Repository<InvestSetting>,
    private readonly toss: TossClientService,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  /** 데이터 초기화 — 설정의 reset_version이 RESET_VERSION보다 작을 때 한 번만. 여러 프로세스가 떠도 advisory lock으로 한 번만 돈다 */
  async onModuleInit(): Promise<void> {
    try {
      await this.ds.transaction(async (m) => {
        await m.query(`SELECT pg_advisory_xact_lock(hashtext('invest_diary_reset'))`);
        const [row] = await m.find(InvestSetting, { order: { id: 'ASC' }, take: 1 });
        if (row && row.resetVersion >= RESET_VERSION) return;
        const quotes = await m.createQueryBuilder().delete().from(InvestQuote).execute();
        const entries = await m.createQueryBuilder().delete().from(InvestEntry).execute();
        const s = row ?? m.create(InvestSetting, { excludedSymbols: [] });
        s.resetVersion = RESET_VERSION;
        s.lastCollectedAt = null;
        s.lastCollectResult = null;
        await m.save(s);
        this.logger.log(
          `투자일기 초기화(v${RESET_VERSION}): 시세 ${quotes.affected ?? 0}건·일기 ${entries.affected ?? 0}건 삭제`,
        );
      });
    } catch (e) {
      this.logger.error(`투자일기 초기화 실패: ${(e as Error).message}`);
    }
  }

  // ───────── 설정 ─────────

  async getSettingRow(): Promise<InvestSetting> {
    const [row] = await this.settingRepo.find({ order: { id: 'ASC' }, take: 1 });
    if (row) return row;
    return this.settingRepo.save(this.settingRepo.create({ excludedSymbols: [] }));
  }

  async getSettings() {
    const s = await this.getSettingRow();
    const rows: { symbol: string }[] = await this.quoteRepo
      .createQueryBuilder('q')
      .select('DISTINCT q.symbol', 'symbol')
      .getRawMany();
    let held: string[] = [];
    try {
      held = (await this.toss.getHoldingsAll()).items.map((i) => i.symbol);
    } catch (e) {
      this.logger.warn(`보유 종목 조회 실패: ${(e as Error).message}`);
    }
    const symbols = [...new Set([...held, ...rows.map((r) => r.symbol), ...s.excludedSymbols])].sort();
    return {
      collectCron: process.env.INVEST_COLLECT_CRON ?? '0 7 * * *',
      excludedSymbols: s.excludedSymbols,
      symbols: symbols.map((symbol) => ({ symbol, excluded: s.excludedSymbols.includes(symbol) })),
      lastCollectedAt: s.lastCollectedAt,
      lastCollectResult: s.lastCollectResult,
      quoteCount: await this.quoteRepo.count(),
    };
  }

  async updateSettings(excludedSymbols: string[]) {
    const s = await this.getSettingRow();
    s.excludedSymbols = [...new Set(excludedSymbols.map((x) => x.trim().toUpperCase()).filter(Boolean))];
    await this.settingRepo.save(s);
    return this.getSettings();
  }

  // ───────── 수집 ─────────

  /**
   * 토스 보유 종목의 마지막 완결 일봉을 (date, symbol) upsert.
   * 과거 채우기는 하지 않는다 — 일기는 만든 날부터 매일 모아 간다(2026-12-06 결정).
   */
  async collect(): Promise<{ symbols: string[]; saved: number; latestDate: string | null; errors: string[] }> {
    const settings = await this.getSettingRow();
    const holdings = (await this.toss.getHoldingsAll()).items.filter(
      (h) => Number(h.quantity) > 0 && !settings.excludedSymbols.includes(h.symbol),
    );
    let usdKrw: number | null = null;
    try {
      usdKrw = Number((await this.toss.getExchangeRate()).rate) || null;
    } catch (e) {
      this.logger.warn(`환율 조회 실패: ${(e as Error).message}`);
    }

    const today = kstDate();
    const errors: string[] = [];
    let saved = 0;
    let latestDate: string | null = null;

    for (const h of holdings) {
      try {
        // 전일 종가(등락률)를 구하려고 며칠 받되 저장은 마지막 완결 일봉 하나만
        const res = await this.toss.getCandles(h.symbol, '1d', 5);
        const rows = toCandleRows(res.candles, today);
        for (const r of rows.slice(-1)) {
          await this.upsertQuote(r.date, h.symbol, {
            name: h.name,
            open: r.open,
            high: r.high,
            low: r.low,
            close: r.close,
            volume: r.volume,
            prevClose: r.prevClose,
            changeRate: r.changeRate,
            ...holdingSnapshot(h, r.close),
            usdKrw,
          });
          saved++;
          if (!latestDate || r.date > latestDate) latestDate = r.date;
        }
      } catch (e) {
        errors.push(`${h.symbol}: ${(e as Error).message}`);
        this.logger.error(`${h.symbol} 수집 실패: ${(e as Error).message}`);
      }
    }

    const result = { symbols: holdings.map((h) => h.symbol), saved, latestDate, errors };
    settings.lastCollectedAt = new Date();
    settings.lastCollectResult = errors.length
      ? `일부 실패 (${errors.length}건): ${errors[0]}`
      : `성공 · ${holdings.length}종목`;
    await this.settingRepo.save(settings);
    return result;
  }

  async upsertQuote(date: string, symbol: string, values: Partial<InvestQuote>): Promise<void> {
    const write = async () => {
      const row =
        (await this.quoteRepo.findOne({ where: { date, symbol } })) ?? this.quoteRepo.create({ date, symbol });
      Object.assign(row, values);
      await this.quoteRepo.save(row);
    };
    try {
      await write();
    } catch (e) {
      // 클러스터의 다른 프로세스가 같은 행을 먼저 넣은 경우(unique 위반) — 한 번 더 시도하면 갱신으로 처리된다
      if ((e as { code?: string }).code !== '23505') throw e;
      await write();
    }
  }

  // ───────── 조회 ─────────

  async getDays(dto: DaysQueryDto): Promise<DaySummary[]> {
    const where: FindOptionsWhere<InvestQuote> = {};
    if (dto.from && dto.to) where.date = Between(dto.from, dto.to);
    else if (dto.from) where.date = MoreThanOrEqual(dto.from);
    else if (dto.to) where.date = LessThanOrEqual(dto.to);

    const limit = dto.limit ?? 60;
    // 시세가 있는 날 + 일기가 있는 날의 합집합, 최신순
    const quoteDates: { date: string }[] = await this.quoteRepo
      .createQueryBuilder('q')
      .select('DISTINCT q.date', 'date')
      .where(dto.from ? 'q.date >= :from' : '1=1', { from: dto.from })
      .andWhere(dto.to ? 'q.date <= :to' : '1=1', { to: dto.to })
      .orderBy('q.date', 'DESC')
      .limit(limit)
      .getRawMany();
    const entries = await this.entryRepo.find({
      where: where.date ? { date: where.date } : {},
      order: { date: 'DESC' },
      take: limit,
    });
    const dates = [...new Set([...quoteDates.map((r) => r.date), ...entries.map((e) => e.date)])]
      .sort((a, b) => b.localeCompare(a))
      .slice(0, limit);
    if (dates.length === 0) return [];

    const quotes = await this.quoteRepo.find({ where: { date: Between(dates[dates.length - 1], dates[0]) } });
    const entryByDate = new Map(entries.map((e) => [e.date, e]));
    return dates.map((date) =>
      summarizeDay(
        date,
        quotes.filter((q) => q.date === date).sort((a, b) => a.symbol.localeCompare(b.symbol)),
        entryByDate.get(date) ?? null,
      ),
    );
  }

  async getDay(date: string) {
    const [quotes, entry] = await Promise.all([
      this.quoteRepo.find({ where: { date }, order: { symbol: 'ASC' } }),
      this.entryRepo.findOne({ where: { date } }),
    ]);
    return { ...summarizeDay(date, quotes, entry), entry, details: quotes };
  }

  async getSymbolHistory(dto: SymbolHistoryDto) {
    const symbol = dto.symbol.trim().toUpperCase();
    const rows = await this.quoteRepo.find({ where: { symbol }, order: { date: 'DESC' }, take: dto.days ?? 30 });
    const entries = rows.length
      ? await this.entryRepo.find({ where: { date: Between(rows[rows.length - 1].date, rows[0].date) } })
      : [];
    const withEntry = new Set(entries.filter((e) => e.content || e.photos.length).map((e) => e.date));
    return {
      symbol,
      name: rows[0]?.name ?? null,
      rows: rows.reverse().map((r) => ({ ...r, hasEntry: withEntry.has(r.date) })),
    };
  }

  // ───────── 일기 ─────────

  async saveEntry(dto: SaveEntryDto): Promise<InvestEntry> {
    if (dto.date > kstDate()) throw new BadRequestException('미래 날짜의 일기는 쓸 수 없습니다.');
    const row =
      (await this.entryRepo.findOne({ where: { date: dto.date } })) ??
      this.entryRepo.create({ date: dto.date, content: null, photos: [] });
    if (dto.content !== undefined) row.content = dto.content.trim() === '' ? null : dto.content;
    if (dto.photos !== undefined) row.photos = dto.photos;
    try {
      return await this.entryRepo.save(row);
    } catch (e) {
      if ((e as { code?: string }).code !== '23505') throw e;
      const existing = await this.entryRepo.findOneOrFail({ where: { date: dto.date } });
      if (dto.content !== undefined) existing.content = row.content;
      if (dto.photos !== undefined) existing.photos = row.photos;
      return this.entryRepo.save(existing);
    }
  }

  async deleteEntry(date: string): Promise<void> {
    await this.entryRepo.delete({ date });
  }
}
