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
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { MaterialStatus, SiteStatus, SiteWorkType } from '../entities';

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
  @IsString() @MaxLength(200) @Transform(trim)
  name: string;

  @ApiProperty({ enum: SiteWorkType })
  @IsEnum(SiteWorkType)
  workType: SiteWorkType;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) @Transform(trim)
  address?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) @Transform(trim)
  memo?: string;
}

export class UpdateSiteDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) @Transform(trim)
  name?: string;

  @ApiPropertyOptional({ enum: SiteWorkType }) @IsOptional() @IsEnum(SiteWorkType)
  workType?: SiteWorkType;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) @Transform(trim)
  address?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) @Transform(trim)
  memo?: string | null;

  @ApiPropertyOptional({ enum: SiteStatus }) @IsOptional() @IsEnum(SiteStatus)
  status?: SiteStatus;
}

export class CreateZoneDto {
  @ApiProperty() @IsInt() siteId: number;

  @ApiProperty({ example: '옥상 A' })
  @IsString() @MaxLength(100) @Transform(trim)
  name: string;
}

export class UpdateZoneDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) @Transform(trim)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) @Transform(trim)
  memo?: string | null;

  @ApiPropertyOptional({ type: [PhotoDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => PhotoDto)
  photos?: PhotoDto[];
}

export class ReorderDto {
  @ApiProperty({ type: [Number] }) @IsArray() @IsInt({ each: true })
  ids: number[];
}

export class CreateMaterialDto {
  @ApiProperty() @IsInt() zoneId: number;

  @ApiProperty({ example: '우레탄 중도' })
  @IsString() @MaxLength(100) @Transform(trim)
  name: string;

  @ApiPropertyOptional({ example: '20kg 세트' }) @IsOptional() @IsString() @MaxLength(100) @Transform(trim)
  spec?: string;

  @ApiPropertyOptional({ example: 3 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000)
  quantity?: number;

  @ApiPropertyOptional({ example: '통' }) @IsOptional() @IsString() @MaxLength(10) @Transform(trim)
  unit?: string;

  @ApiPropertyOptional({ enum: MaterialStatus }) @IsOptional() @IsEnum(MaterialStatus)
  status?: MaterialStatus;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) @Transform(trim)
  memo?: string;

  @ApiPropertyOptional({ type: [PhotoDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => PhotoDto)
  photos?: PhotoDto[];
}

export class UpdateMaterialDto {
  /** 다른 구역으로 옮기기 */
  @ApiPropertyOptional() @IsOptional() @IsInt()
  zoneId?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) @Transform(trim)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) @Transform(trim)
  spec?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000)
  quantity?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) @Transform(trim)
  unit?: string;

  @ApiPropertyOptional({ enum: MaterialStatus }) @IsOptional() @IsEnum(MaterialStatus)
  status?: MaterialStatus;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) @Transform(trim)
  memo?: string | null;

  @ApiPropertyOptional({ type: [PhotoDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => PhotoDto)
  photos?: PhotoDto[];
}

export class CreatePresetDto {
  @ApiProperty({ enum: SiteWorkType }) @IsEnum(SiteWorkType)
  workType: SiteWorkType;

  @ApiProperty() @IsString() @MaxLength(100) @Transform(trim)
  name: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) @Transform(trim)
  defaultUnit?: string;
}

export class UpdatePresetDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) @Transform(trim)
  name?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) @Transform(trim)
  defaultUnit?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  hidden?: boolean;
}
