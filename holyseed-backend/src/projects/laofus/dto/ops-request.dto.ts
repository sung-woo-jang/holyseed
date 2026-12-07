import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, Min } from 'class-validator';
import { OPS_ACTIONS, type OpsAction } from '../services/ops.service';

export class LaofusOpsRequestDto {
  @ApiProperty({ description: '운영 작업', enum: OPS_ACTIONS })
  @IsIn(OPS_ACTIONS as unknown as string[], { message: '알 수 없는 작업이에요.' })
  action: OpsAction;

  @ApiPropertyOptional({ description: '새 사이클 원금(USD) — start-cycle에서만', example: 5000 })
  @IsOptional()
  @IsNumber({}, { message: '원금은 숫자여야 해요.' })
  @Min(0)
  principal?: number;
}
