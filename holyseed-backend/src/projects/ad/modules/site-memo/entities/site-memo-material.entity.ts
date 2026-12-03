import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import { numeric } from '../../../common/numeric.transformer';
import { SiteMemoPhoto } from './site-memo-zone.entity';

/**
 * 현장 자재 메모 — 구역 안의 자재 항목 한 줄.
 * quantity = 미사용(현재 남은 수량), 사용 합계는 site_memo_usages 기록에서 계산, 총 = 미사용 + 사용.
 * 상태(미개봉·사용 중 등)는 두지 않는다 — 수량만 센다.
 */
@Entity('site_memo_materials', { schema: 'ad' })
@Index(['zoneId'])
export class SiteMemoMaterial extends BaseEntity {
  @Column({ name: 'zone_id' })
  zoneId: number;

  @Column({ length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  spec: string | null;

  /** 처음 들어온(등록한) 수량 — 기록용. 이후 입고는 사용 기록의 RESTOCK으로 남는다 */
  @Column({ name: 'initial_quantity', type: 'decimal', precision: 12, scale: 2, default: 0, transformer: numeric })
  initialQuantity: number;

  /** 미사용 수량 */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 1, transformer: numeric })
  quantity: number;

  @Column({ length: 10, default: '개' })
  unit: string;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  photos: SiteMemoPhoto[];
}
