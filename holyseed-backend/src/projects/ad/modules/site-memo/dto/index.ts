import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { SiteStatus, SiteWorkType } from '../entities';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class PhotoDto {
  @IsString() filename: string;
  @IsString() path: string;
  @IsString() url: string;
}

export class IdDto {
  @ApiProperty() @IsInt() id: number;
}

export class CreateSiteDto {
  @ApiProperty({ example: '계산동 ○○아파트' })
  @IsString()
  @MaxLength(200)
  @Transform(trim)
  name: string;

  @ApiProperty({ enum: SiteWorkType })
  @IsEnum(SiteWorkType)
  workType: SiteWorkType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(trim)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  memo?: string;
}

export class UpdateSiteDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trim)
  name?: string;

  @ApiPropertyOptional({ enum: SiteWorkType })
  @IsOptional()
  @IsEnum(SiteWorkType)
  workType?: SiteWorkType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(trim)
  address?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  memo?: string | null;

  @ApiPropertyOptional({ enum: SiteStatus })
  @IsOptional()
  @IsEnum(SiteStatus)
  status?: SiteStatus;
}

export class CreateZoneDto {
  @ApiProperty() @IsInt() siteId: number;

  @ApiProperty({ example: '옥상 A' })
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  name: string;
}

export class UpdateZoneDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  memo?: string | null;

  @ApiPropertyOptional({ type: [PhotoDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PhotoDto)
  photos?: PhotoDto[];
}

export class ReorderDto {
  @ApiProperty({ type: [Number] })
  @IsArray()
  @IsInt({ each: true })
  ids: number[];
}

export class CreateMaterialDto {
  @ApiProperty({ description: '현장 id' }) @IsInt() siteId: number;

  @ApiProperty({ example: '우레탄 중도' })
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  name: string;

  @ApiPropertyOptional({ example: '20kg 세트' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  spec?: string;

  @ApiPropertyOptional({ example: 40, description: '처음 들어온 수량 — 전부 현장 보관으로 들어간다' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  quantity?: number;

  @ApiPropertyOptional({ example: '통' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  @Transform(trim)
  unit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  memo?: string;

  @ApiPropertyOptional({ type: [PhotoDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PhotoDto)
  photos?: PhotoDto[];
}

export class UpdateMaterialDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  spec?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  @Transform(trim)
  unit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @Transform(trim)
  memo?: string | null;

  @ApiPropertyOptional({ type: [PhotoDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PhotoDto)
  photos?: PhotoDto[];
}

class RecordBaseDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(trim)
  memo?: string;

  @ApiPropertyOptional({ example: '2026-12-03', description: '기록할 날 (기본: 오늘)' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '날짜는 YYYY-MM-DD 형식이어야 합니다.' })
  usedOn?: string;
}

/** 입고 — 늘 현장 보관으로 들어온다 */
export class UsageDto extends RecordBaseDto {
  @ApiProperty({ example: 3, description: '들어온(쓴) 수량 — 0보다 커야 함' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100000)
  amount: number;
}

/** 사용 — 어느 칸에서 썼는지 (zoneId 없거나 null = 현장 보관) */
export class UseDto extends UsageDto {
  @ApiPropertyOptional({ description: '쓴 구역 id — 없거나 null이면 현장 보관에서 차감', nullable: true })
  @IsOptional()
  @IsInt()
  zoneId?: number | null;
}

export class MoveItemDto {
  @ApiPropertyOptional({ description: '보내는 칸 구역 id (null = 현장 보관)', nullable: true })
  @IsOptional()
  @IsInt()
  fromZoneId?: number | null;

  @ApiPropertyOptional({ description: '받는 칸 구역 id (null = 현장 보관)', nullable: true })
  @IsOptional()
  @IsInt()
  toZoneId?: number | null;

  @ApiProperty({ example: 4 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100000)
  amount: number;
}

/** 나누기·옮기기 — 여러 칸 이동을 한 번에 (순서대로 적용, 하나라도 모자라면 전부 취소) */
export class DistributeDto extends RecordBaseDto {
  @ApiProperty({ type: [MoveItemDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => MoveItemDto)
  moves: MoveItemDto[];
}

/** 칸 수량을 직접 맞춤 — 차이만큼 보정 기록 */
export class AdjustDto extends RecordBaseDto {
  @ApiPropertyOptional({ description: '맞출 칸 구역 id (없거나 null = 현장 보관)', nullable: true })
  @IsOptional()
  @IsInt()
  zoneId?: number | null;

  @ApiProperty({ example: 10, description: '그 칸의 실제 남은 수량' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  quantity: number;
}

export class UsagesQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() materialId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() zoneId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() siteId?: number;
  @ApiPropertyOptional({ example: 100 }) @IsOptional() @IsInt() @Min(1) @Max(300) limit?: number;
}

export class CreatePresetDto {
  @ApiProperty({ enum: SiteWorkType })
  @IsEnum(SiteWorkType)
  workType: SiteWorkType;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  @Transform(trim)
  defaultUnit?: string;
}

export class UpdatePresetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  @Transform(trim)
  defaultUnit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  hidden?: boolean;
}
