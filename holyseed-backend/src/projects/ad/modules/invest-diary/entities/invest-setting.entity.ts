import { Column, Entity } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';

/** 투자일기 설정 — 한 행(id 최소값)만 사용 */
@Entity('invest_settings', { schema: 'ad' })
export class InvestSetting extends BaseEntity {
  @Column({ name: 'excluded_symbols', type: 'jsonb', default: () => "'[]'" })
  excludedSymbols: string[];

  @Column({ name: 'last_collected_at', type: 'timestamptz', nullable: true })
  lastCollectedAt: Date | null;

  @Column({ name: 'last_collect_result', type: 'text', nullable: true })
  lastCollectResult: string | null;
}
