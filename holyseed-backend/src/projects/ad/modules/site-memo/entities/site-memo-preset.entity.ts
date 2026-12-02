import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import { SiteWorkType } from './site-memo-site.entity';

/** 추천 자재 목록 (사용자별, 처음 조회할 때 기본값 복사) */
@Entity('site_memo_presets', { schema: 'ad' })
@Index(['userId', 'workType'])
export class SiteMemoPreset extends BaseEntity {
  @Column({ name: 'user_id' })
  userId: number;

  @Column({ name: 'work_type', type: 'varchar', length: 10 })
  workType: SiteWorkType;

  @Column({ length: 100 })
  name: string;

  @Column({ name: 'default_unit', length: 10, default: '개' })
  defaultUnit: string;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @Column({ default: false })
  hidden: boolean;
}
