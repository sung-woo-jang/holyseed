import { api } from '../lib/api';

export interface DayQuoteBrief {
  symbol: string;
  close: number;
  changeRate: number | null;
}

export interface DaySummaryDto {
  date: string;
  hasEntry: boolean;
  content: string | null;
  photos: string[];
  quotes: DayQuoteBrief[];
  /** 보유 종목 평가액 합($) — 보유 정보 없는 백필 행뿐이면 null */
  totalValue: number | null;
  dailyPnl: number | null;
  dailyPnlRate: number | null;
}

export interface InvestQuoteDto {
  date: string;
  symbol: string;
  name: string | null;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  prevClose: number | null;
  changeRate: number | null;
  quantity: number | null;
  avgPrice: number | null;
  marketValue: number | null;
  profitLoss: number | null;
  profitRate: number | null;
}

export interface InvestEntryDto {
  id: number;
  date: string;
  content: string | null;
  photos: string[];
}

export interface DayDetailDto extends DaySummaryDto {
  entry: InvestEntryDto | null;
  details: InvestQuoteDto[];
}

export interface SymbolHistoryDto {
  symbol: string;
  name: string | null;
  rows: (InvestQuoteDto & { hasEntry: boolean })[];
}

export interface InvestSettingsDto {
  collectCron: string;
  excludedSymbols: string[];
  symbols: { symbol: string; excluded: boolean }[];
  lastCollectedAt: string | null;
  lastCollectResult: string | null;
  quoteCount: number;
}

export interface CollectResultDto {
  symbols: string[];
  saved: number;
  latestDate: string | null;
  errors: string[];
}

export interface HistorySymbolDto {
  symbol: string;
  candleDays: number;
  from: string | null;
  to: string | null;
  verifiedFrom: string | null;
  mismatches: string[];
  finalQuantity: number | null;
  currentQuantity: number;
  finalAvgPrice: number | null;
  tossAvgPrice: number;
  avgTrusted: boolean;
  saved: number;
}

export interface HistoryReportDto {
  since: string;
  applied: boolean;
  ledgerThrough: string | null;
  sources: { ledger: number; laofusTrades: number; vrFills: number; spacexEntries: number };
  unmatchedLedgerNames: string[];
  skippedEntries: string[];
  symbols: HistorySymbolDto[];
}

export const investDiaryApi = {
  history: (apply: boolean, since?: string) =>
    api.post<HistoryReportDto>('/invest-diary/history', { apply, since }, { timeout: 120000 }).then((r) => r.data),
  days: (dto: { from?: string; to?: string; limit?: number }) =>
    api.post<DaySummaryDto[]>('/invest-diary/days', dto).then((r) => r.data),
  day: (date: string) => api.post<DayDetailDto>('/invest-diary/day', { date }).then((r) => r.data),
  symbolHistory: (symbol: string, days = 30) =>
    api.post<SymbolHistoryDto>('/invest-diary/symbol-history', { symbol, days }).then((r) => r.data),
  saveEntry: (dto: { date: string; content?: string; photos?: string[] }) =>
    api.post<InvestEntryDto>('/invest-diary/entry', dto).then((r) => r.data),
  removeEntry: (date: string) => api.post('/invest-diary/entry/delete', { date }).then((r) => r.data),
  collect: (backfillDays?: number) =>
    api.post<CollectResultDto>('/invest-diary/collect', backfillDays ? { backfillDays } : {}, { timeout: 60000 }).then((r) => r.data),
  settings: () => api.get<InvestSettingsDto>('/invest-diary/settings').then((r) => r.data),
  updateSettings: (excludedSymbols: string[]) =>
    api.post<InvestSettingsDto>('/invest-diary/settings', { excludedSymbols }).then((r) => r.data),
  uploadPhotos: (files: { uri: string; name: string; type: string }[]) => {
    const form = new FormData();
    files.forEach((f) => form.append('photos', f as unknown as Blob));
    return api
      .post<{ photos: { url: string }[] }>('/invest-diary/upload-photos', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 30000,
      })
      .then((r) => r.data.photos.map((p) => p.url));
  },
};
