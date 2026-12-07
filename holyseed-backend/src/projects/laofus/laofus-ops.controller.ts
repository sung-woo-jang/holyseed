import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { OwnerOnly } from '@common/decorators';
import { LaofusOpsService } from './services/ops.service';
import { LaofusOpsRequestDto } from './dto/ops-request.dto';

function ok<T>(data: T, message = '조회 성공') {
  return { success: true, message, data, timestamp: new Date().toISOString() };
}

/**
 * 앱 운영 화면 — 일시정지/재개·사이클 종료·새 사이클 시작·지금 실행.
 * 소유자 로그인 필수(legacyPublic 없음). 실행은 항상 preview와 같은 점검을 다시 통과해야 한다.
 */
@ApiTags('LAOFUS 무한매수법 — 운영')
@OwnerOnly()
@Controller('laofus/ops')
export class LaofusOpsController {
  constructor(private readonly ops: LaofusOpsService) {}

  @Get()
  @ApiOperation({ summary: '운영 화면 개요 (상태·직전 사이클·운영 기록)' })
  async overview() {
    return ok(await this.ops.overview());
  }

  @Post('preview')
  @ApiOperation({ summary: '작업 미리보기 — 계좌 점검 + 바뀔 값 (지금 실행은 dry-run 주문 줄 포함)' })
  async preview(@Body() dto: LaofusOpsRequestDto) {
    return ok(await this.ops.preview(dto.action, dto.principal));
  }

  @Post('execute')
  @ApiOperation({ summary: '작업 실행 — 점검을 다시 돌려 하나라도 실패면 거부' })
  async execute(@Body() dto: LaofusOpsRequestDto) {
    const r = await this.ops.execute(dto.action, dto.principal);
    return ok(r, r.message);
  }
}
