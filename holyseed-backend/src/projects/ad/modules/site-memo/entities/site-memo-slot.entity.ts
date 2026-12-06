import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import { numeric } from '../../../common/numeric.transformer';

/** 현장 자재 메모 — 자재를 구역에 나눈 칸. (자재, 구역)당 한 행, quantity = 그 구역에 남은 수량 */
@Entity('site_memo_slots', { schema: 'ad' })
@Index(['materialId', 'zoneId'], { unique: true })
@Index('IDX_site_memo_slots_zone', ['zoneId'])
export class SiteMemoSlot extends BaseEntity {
  @Column({ name: 'material_id' })
  materialId: number;

  @Column({ name: 'zone_id' })
  zoneId: number;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0, transformer: numeric })
  quantity: number;
}
