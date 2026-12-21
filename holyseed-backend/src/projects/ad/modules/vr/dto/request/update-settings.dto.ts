import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class UpdateSettingsDto {
  @ApiPropertyOptional({ description: '종목' })
  @IsOptional()
  @IsString()
  symbol?: string;

  @ApiPropertyOptional({ description: 'G (기울기)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  gFactor?: number;

  @ApiPropertyOptional({ description: '밴드 (%)' })
  @IsOptional()
  @IsNumber()
  bandPct?: number;

  @ApiPropertyOptional({ description: '사이클당 적립금 ($)' })
  @IsOptional()
  @IsNumber()
  depositAmount?: number;

  @ApiPropertyOptional({ description: 'Pool 사용 한도 (%)' })
  @IsOptional()
  @IsNumber()
  poolLimitPct?: number;

  @ApiPropertyOptional({ description: '예약 계단 칸 수 (매수·매도 각각, 1~10)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  ladderSteps?: number;

  @ApiPropertyOptional({ description: '예약 계단 목표 칸 간격 % (0.1~5) — 칸당 수량 = max(1, round(보유 × 이 값%))' })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(5)
  ladderStepPct?: number;

  @ApiPropertyOptional({ description: 'Overview 페이지 통계 카드 표시 순서 (카드 id 배열)' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cardOrder?: string[];

  @ApiPropertyOptional({ description: 'Overview 페이지에서 숨길 카드 id 목록' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  hiddenCards?: string[];
}
