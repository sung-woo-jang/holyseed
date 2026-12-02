import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';

export class SiteMemoPhoto {
  filename: string;
  path: string;
  url: string;
}

/** 현장 자재 메모 — 구역 */
@Entity('site_memo_zones', { schema: 'ad' })
@Index(['siteId'])
export class SiteMemoZone extends BaseEntity {
  @Column({ name: 'site_id' })
  siteId: number;

  @Column({ length: 100 })
  name: string;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  photos: SiteMemoPhoto[];

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;
}
