import { Public } from '@common/decorators';
import { isOwner } from '@common/utils/owner';
import { Body, Controller, ForbiddenException, Get, Param, ParseIntPipe, Post, Request, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { TripService } from './trip.service';

const ok = (message: string, data: unknown) => ({
  success: true,
  message,
  data,
  timestamp: new Date().toISOString(),
});

/** 여행 일정표(대시보드 도구). 예약 정보가 들어 있어 OWNER_ONLY=false여도 항상 소유자를 직접 확인한다. */
@ApiTags('여행 일정표')
@Controller('ad/trip')
export class TripController {
  constructor(private readonly trip: TripService) {}

  private assertOwner(req: any) {
    if (!isOwner(req.user)) throw new ForbiddenException('소유자 계정만 사용할 수 있어요.');
  }

  @Get()
  @Throttle({ default: { limit: 600, ttl: 60000 } })
  @ApiOperation({ summary: '여행 정보·항목·저장된 상태 조회' })
  async get(@Request() req: any) {
    this.assertOwner(req);
    return ok('조회 성공', await this.trip.get());
  }

  @Post('ops')
  @Throttle({ default: { limit: 600, ttl: 60000 } })
  @ApiOperation({ summary: '변경 적용 (배치·찜·완료·메모·일정)' })
  async ops(@Request() req: any, @Body() body: Record<string, unknown>) {
    this.assertOwner(req);
    return ok('저장되었습니다.', await this.trip.applyOps(body?.ops));
  }

  /** 사진·영상. 토큰은 로그인한 소유자만 받는다. sendFile이 Range 응답을 처리한다(아이폰 재생에 필요). */
  @Get('media/:token/:no/:kind/:index')
  @Public()
  @SkipThrottle()
  @ApiOperation({ summary: '서명 토큰으로 사진·영상 보기' })
  async media(
    @Param('token') token: string,
    @Param('no', ParseIntPipe) no: number,
    @Param('kind') kind: string,
    @Param('index', ParseIntPipe) index: number,
    @Res() res: Response,
  ) {
    const path = await this.trip.mediaFile(token, no, kind, index);
    res.set({ 'Cache-Control': 'private, max-age=86400', 'X-Accel-Buffering': 'no', 'Referrer-Policy': 'no-referrer' });
    res.sendFile(path, { cacheControl: false }, (err) => {
      // 재생 위치를 옮기면 브라우저가 연결을 끊는다. 그때는 넘기고, 응답 전 오류(잘못된 Range 등)만 알린다.
      if (err && !res.headersSent) res.status((err as { status?: number }).status ?? 500).end();
    });
  }
}
