import { Column, Entity, Index } from 'typeorm';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BaseEntity } from '@common/entities/base.entity';
import { numeric } from '../../../common/numeric.transformer';

/**
 * 투자일기 일별 종목 시세 — (date, symbol)당 한 행.
 * date는 미국 거래일(토스 일봉 날짜). 보유 수량·평단은 토스가 "현재" 값만 줘서 수집한 시점 값을 저장하고,
 * 과거 백필 행은 null.
 */
@Entity('invest_quotes', { schema: 'ad' })
@Index(['date', 'symbol'], { unique: true })
// TypeORM은 인덱스 이름을 컬럼을 정렬해 해시하므로 (date, symbol)과 (symbol, date)가 같은 이름이 돼 충돌한다 — 이름을 직접 지정
@Index('IDX_invest_quotes_symbol_date', ['symbol', 'date'])
export class InvestQuote extends BaseEntity {
  @ApiProperty({ description: '미국 거래일', example: '2026-12-04' })
  @Column({ type: 'date' })
  date: string;

  @ApiProperty({ example: 'TQQQ' })
  @Column({ length: 20 })
  symbol: string;

  @ApiPropertyOptional({ description: '종목명' })
  @Column({ type: 'varchar', length: 100, nullable: true })
  name: string | null;

  @Column({ type: 'decimal', precision: 14, scale: 4, transformer: numeric })
  open: number;

  @Column({ type: 'decimal', precision: 14, scale: 4, transformer: numeric })
  high: number;

  @Column({ type: 'decimal', precision: 14, scale: 4, transformer: numeric })
  low: number;

  @Column({ type: 'decimal', precision: 14, scale: 4, transformer: numeric })
  close: number;

  @Column({ type: 'decimal', precision: 20, scale: 2, transformer: numeric, nullable: true })
  volume: number | null;

  @ApiPropertyOptional({ description: '전일 종가 — 직전 일봉 기준' })
  @Column({ name: 'prev_close', type: 'decimal', precision: 14, scale: 4, transformer: numeric, nullable: true })
  prevClose: number | null;

  @ApiPropertyOptional({ description: '전일 대비 등락률 (%)' })
  @Column({ name: 'change_rate', type: 'decimal', precision: 10, scale: 4, transformer: numeric, nullable: true })
  changeRate: number | null;

  @ApiPropertyOptional({ description: '수집 시점 보유 수량 (과거 백필은 null)' })
  @Column({ type: 'decimal', precision: 20, scale: 8, transformer: numeric, nullable: true })
  quantity: number | null;

  @ApiPropertyOptional({ description: '수집 시점 평단 ($)' })
  @Column({ name: 'avg_price', type: 'decimal', precision: 14, scale: 4, transformer: numeric, nullable: true })
  avgPrice: number | null;

  @ApiPropertyOptional({ description: '평가액 ($) = 수량 × 종가' })
  @Column({ name: 'market_value', type: 'decimal', precision: 18, scale: 4, transformer: numeric, nullable: true })
  marketValue: number | null;

  @ApiPropertyOptional({ description: '평가손익 ($) = (종가 − 평단) × 수량' })
  @Column({ name: 'profit_loss', type: 'decimal', precision: 18, scale: 4, transformer: numeric, nullable: true })
  profitLoss: number | null;

  @ApiPropertyOptional({ description: '평가손익률 (%)' })
  @Column({ name: 'profit_rate', type: 'decimal', precision: 10, scale: 4, transformer: numeric, nullable: true })
  profitRate: number | null;

  @ApiPropertyOptional({ description: '수집 시점 USD/KRW 환율' })
  @Column({ name: 'usd_krw', type: 'decimal', precision: 12, scale: 4, transformer: numeric, nullable: true })
  usdKrw: number | null;
}
