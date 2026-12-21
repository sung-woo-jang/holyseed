import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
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

  @ApiPropertyOptional({
    description: '키워드 전체 목록 (생략하면 그대로, 빈 배열이면 비움, 최대 20개·각 30자)',
    example: ['반도체', 'FOMC'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  keywords?: string[];
}

export class SearchKeywordsDto {
  @ApiProperty({ description: '찾을 키워드 (1~10개, 대소문자 무시)', example: ['반도체'] })
  @IsArray()
  @ArrayMinSize(1, { message: '키워드를 하나 이상 넣어 주세요.' })
  @ArrayMaxSize(10, { message: '키워드는 한 번에 10개까지 찾을 수 있습니다.' })
  @IsString({ each: true })
  keywords: string[];

  @ApiPropertyOptional({ description: 'any = 하나라도 맞으면, all = 모두 맞아야 (기본 any)', enum: ['any', 'all'] })
  @IsOptional()
  @IsIn(['any', 'all'])
  match?: 'any' | 'all';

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

export class UpdateSettingsDto {
  @ApiProperty({ description: '수집에서 제외할 종목 (전체 교체)', example: ['UPRO'] })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  excludedSymbols: string[];
}
