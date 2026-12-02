import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';

export enum SiteWorkType {
  ROOF = 'ROOF',
  PARKING = 'PARKING',
  ETC = 'ETC',
}

export enum SiteStatus {
  ACTIVE = 'ACTIVE',
  DONE = 'DONE',
}

/** 현장 자재 메모 — 현장 (사용자별) */
@Entity('site_memo_sites', { schema: 'ad' })
@Index(['userId', 'status'])
export class SiteMemoSite extends BaseEntity {
  @Column({ name: 'user_id' })
  userId: number;

  @Column({ length: 200 })
  name: string;

  @Column({ name: 'work_type', type: 'varchar', length: 10, default: SiteWorkType.ETC })
  workType: SiteWorkType;

  @Column({ type: 'varchar', length: 300, nullable: true })
  address: string | null;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  @Column({ type: 'varchar', length: 10, default: SiteStatus.ACTIVE })
  status: SiteStatus;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;
}
