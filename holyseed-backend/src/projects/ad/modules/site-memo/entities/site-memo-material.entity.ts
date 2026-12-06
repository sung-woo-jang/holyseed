import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import { numeric } from '../../../common/numeric.transformer';
import { SiteMemoPhoto } from './site-memo-zone.entity';

/**
 * 현장 자재 메모 — 현장 단위 자재 한 줄 (2026-12-06 구조 변경: 구역 → 현장 단위 등록).
 * 수량은 칸으로 나뉜다: 현장 보관(구역 미배정) = storage, 구역별 남은 수량 = site_memo_slots.
 * 사용 합계는 site_memo_logs의 USE 합, 총 = 보관 + 구역 남음 합 + 사용.
 * 예전 테이블(site_memo_materials)과 이름을 달리해 스키마 동기화가 기존 행과 부딪히지 않게 한다.
 */
@Entity('site_memo_site_materials', { schema: 'ad' })
@Index(['siteId'])
export class SiteMemoMaterial extends BaseEntity {
  @Column({ name: 'site_id' })
  siteId: number;

  @Column({ length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  spec: string | null;

  /** 처음 등록한 수량 — 기록용. 이후 입고는 RESTOCK 기록으로 남는다 */
  @Column({ name: 'initial_quantity', type: 'decimal', precision: 12, scale: 2, default: 0, transformer: numeric })
  initialQuantity: number;

  /** 현장 보관(구역에 안 나눈) 남은 수량 */
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0, transformer: numeric })
  storage: number;

  @Column({ length: 10, default: '개' })
  unit: string;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  photos: SiteMemoPhoto[];
}
