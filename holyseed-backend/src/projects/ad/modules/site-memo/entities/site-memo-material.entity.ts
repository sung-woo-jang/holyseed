import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import { numeric } from '../../../common/numeric.transformer';
import { SiteMemoPhoto } from './site-memo-zone.entity';

export enum MaterialStatus {
  NEW = 'NEW',
  IN_USE = 'IN_USE',
  LEFTOVER = 'LEFTOVER',
  DAMAGED = 'DAMAGED',
}

/** 현장 자재 메모 — 구역 안의 자재 항목 한 줄 (같은 자재라도 상태가 다르면 따로 한 줄) */
@Entity('site_memo_materials', { schema: 'ad' })
@Index(['zoneId'])
export class SiteMemoMaterial extends BaseEntity {
  @Column({ name: 'zone_id' })
  zoneId: number;

  @Column({ length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  spec: string | null;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 1, transformer: numeric })
  quantity: number;

  @Column({ length: 10, default: '개' })
  unit: string;

  @Column({ type: 'varchar', length: 10, default: MaterialStatus.NEW })
  status: MaterialStatus;

  @Column({ type: 'text', nullable: true })
  memo: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  photos: SiteMemoPhoto[];
}
