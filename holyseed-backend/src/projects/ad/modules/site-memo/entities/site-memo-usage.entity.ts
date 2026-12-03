import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import { numeric } from '../../../common/numeric.transformer';

export enum UsageKind {
  /** 사용 — 미사용 수량 차감 */
  USE = 'USE',
  /** 입고 — 미사용 수량 추가 */
  RESTOCK = 'RESTOCK',
  /** 수량 직접 보정 (amount는 부호 있는 증감) */
  ADJUST = 'ADJUST',
}

/** 현장 자재 메모 — 자재별 사용·입고 기록 */
@Entity('site_memo_usages', { schema: 'ad' })
@Index(['materialId', 'createdAt'])
export class SiteMemoUsage extends BaseEntity {
  @Column({ name: 'material_id' })
  materialId: number;

  @Column({ type: 'varchar', length: 10 })
  kind: UsageKind;

  /** USE·RESTOCK은 양수, ADJUST는 부호 있는 증감 */
  @Column({ type: 'decimal', precision: 12, scale: 2, transformer: numeric })
  amount: number;

  /** 이 기록 직후의 미사용 수량 */
  @Column({ name: 'after_quantity', type: 'decimal', precision: 12, scale: 2, transformer: numeric })
  afterQuantity: number;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  /** 사용·입고한 날 (YYYY-MM-DD) */
  @Column({ name: 'used_on', type: 'date' })
  usedOn: string;
}
