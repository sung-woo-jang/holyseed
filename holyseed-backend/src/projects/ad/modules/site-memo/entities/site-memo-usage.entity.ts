import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import { numeric } from '../../../common/numeric.transformer';

export enum UsageKind {
  /** 사용 — zoneId 칸(null = 현장 보관)에서 차감 */
  USE = 'USE',
  /** 입고 — 현장 보관에 추가 */
  RESTOCK = 'RESTOCK',
  /** 수량 직접 보정 — zoneId 칸, amount는 부호 있는 증감 */
  ADJUST = 'ADJUST',
  /** 나누기·옮기기 — fromZoneId 칸에서 zoneId 칸으로 (null = 현장 보관). 총은 그대로 */
  MOVE = 'MOVE',
}

/** 현장 자재 메모 — 자재 기록 (사용·입고·보정·나누기). 예전 site_memo_usages를 대신한다 */
@Entity('site_memo_logs', { schema: 'ad' })
@Index(['materialId', 'createdAt'])
export class SiteMemoUsage extends BaseEntity {
  @Column({ name: 'material_id' })
  materialId: number;

  @Column({ type: 'varchar', length: 10 })
  kind: UsageKind;

  /** USE·RESTOCK·MOVE는 양수, ADJUST는 부호 있는 증감 */
  @Column({ type: 'decimal', precision: 12, scale: 2, transformer: numeric })
  amount: number;

  /** USE·ADJUST: 대상 칸, MOVE: 받은 칸, RESTOCK: null — null이면 현장 보관 */
  @Column({ name: 'zone_id', type: 'int', nullable: true })
  zoneId: number | null;

  /** MOVE: 보낸 칸 (null = 현장 보관) */
  @Column({ name: 'from_zone_id', type: 'int', nullable: true })
  fromZoneId: number | null;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  /** 기록한 날 (YYYY-MM-DD) */
  @Column({ name: 'used_on', type: 'date' })
  usedOn: string;
}
