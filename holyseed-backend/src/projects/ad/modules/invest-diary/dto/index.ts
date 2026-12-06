import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = '날짜는 YYYY-MM-DD 형식이어야 합니다.';

export class DaysQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  to?: string;

  @ApiPropertyOptional({ description: '최대 개수 (기본 60, 최대 400)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(400)
  limit?: number;
}

export class DateDto {
  @ApiProperty({ example: '2026-12-04' })
  @Matches(DATE_RE, { message: DATE_MSG })
  date: string;
}

export class SymbolHistoryDto {
  @ApiProperty({ example: 'TQQQ' })
  @IsString()
  @MaxLength(20)
  symbol: string;

  @ApiPropertyOptional({ description: '최근 N일 (기본 30, 최대 400)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(400)
  days?: number;
}

export class SaveEntryDto {
  @ApiProperty({ example: '2026-12-04' })
  @Matches(DATE_RE, { message: DATE_MSG })
  date: string;

  @ApiPropertyOptional({ description: '본문 (생략하면 그대로, 빈 문자열이면 비움)' })
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: '일기는 2000자를 넘길 수 없습니다.' })
  content?: string;

  @ApiPropertyOptional({ description: '사진 URL 전체 목록 (생략하면 그대로, 최대 5)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5, { message: '사진은 최대 5장입니다.' })
  @IsString({ each: true })
  photos?: string[];
}

export class CollectDto {
  @ApiPropertyOptional({ description: '과거 시세 백필 일수 (생략하면 최신 1일만, 최대 200)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  backfillDays?: number;
}

export class UpdateSettingsDto {
  @ApiProperty({ description: '수집에서 제외할 종목 (전체 교체)', example: ['UPRO'] })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  excludedSymbols: string[];
}

export class HistoryDto {
  @ApiPropertyOptional({ description: '소급 시작일 (기본 2026-07-01)', example: '2026-07-01' })
  @IsOptional()
  @Matches(DATE_RE, { message: DATE_MSG })
  since?: string;

  @ApiPropertyOptional({ description: 'true면 확인된 구간을 저장, 생략·false면 미리보기만' })
  @IsOptional()
  @IsBoolean()
  apply?: boolean;
}
