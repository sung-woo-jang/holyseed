import { Column, Entity, Index } from 'typeorm';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { BaseEntity } from '@common/entities/base.entity';

/** 투자일기 — 하루 한 편(date 유니크). 글·사진은 모두 선택 */
@Entity('invest_entries', { schema: 'ad' })
@Index(['date'], { unique: true })
export class InvestEntry extends BaseEntity {
  @Column({ type: 'date' })
  date: string;

  @ApiPropertyOptional({ description: '일기 본문' })
  @Column({ type: 'text', nullable: true })
  content: string | null;

  @ApiPropertyOptional({ description: '사진 URL 목록 (최대 5)' })
  @Column({ type: 'jsonb', default: () => "'[]'" })
  photos: string[];
}
