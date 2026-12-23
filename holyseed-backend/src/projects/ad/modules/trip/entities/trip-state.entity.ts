import { Column, Entity } from 'typeorm';
import { BaseEntity } from '@common/entities/base.entity';
import type { TripState } from '../trip-state';

/** 여행 일정표의 배치·찜·완료·메모·시각 일정. 여행 하나당 한 줄 */
@Entity('trip_states', { schema: 'ad' })
export class TripStateEntity extends BaseEntity {
  /** 여행 구분 (데이터 폴더 이름) */
  @Column({ length: 60, unique: true })
  key: string;

  @Column({ type: 'jsonb' })
  data: TripState;
}
