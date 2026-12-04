import { Public } from '@common/decorators';
import { isOwner } from '@common/utils/owner';
import { Body, Controller, ForbiddenException, Get, Param, Post, Request, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { YtdlInfoDto, YtdlJobDto, YtdlStartDto } from './dto';
import { YtdlService, type YtdlJob } from './ytdl.service';

const ok = (message: string, data: unknown) => ({
  success: true,
  message,
  data,
  timestamp: new Date().toISOString(),
});

/** 클라이언트에 내보낼 작업 정보 (서버 파일 경로는 숨긴다) */
const view = (j: YtdlJob) => ({
  id: j.id,
  kind: j.kind,
  status: j.status,
  progress: j.progress,
  title: j.title ?? null,
  fileName: j.fileName ?? null,
  size: j.size ?? null,
  error: j.error ?? null,
});

/**
 * 유튜브 링크 → 영상(mp4)·음원(mp3) 받기. 개인용 도구라 소유자 계정만 쓸 수 있다.
 * OWNER_ONLY=false(롤아웃용)여도 이 도구는 항상 소유자를 직접 확인한다.
 */
@ApiTags('유튜브 다운로드')
@Controller('ad/ytdl')
export class YtdlController {
  constructor(private readonly ytdl: YtdlService) {}

  private assertOwner(req: any) {
    if (!isOwner(req.user)) throw new ForbiddenException('소유자 계정만 사용할 수 있어요.');
    return Number(req.user.userId);
  }

  @Post('info')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: '영상 정보 조회' })
  async info(@Request() req: any, @Body() dto: YtdlInfoDto) {
    this.assertOwner(req);
    return ok('조회 성공', await this.ytdl.info(dto.url));
  }

  @Post('start')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: '받기 시작' })
  async start(@Request() req: any, @Body() dto: YtdlStartDto) {
    const userId = this.assertOwner(req);
    return ok('받기를 시작했어요', view(await this.ytdl.start(userId, dto.url, dto.kind, dto.height)));
  }

  @Post('status')
  @ApiOperation({ summary: '진행 상태 조회' })
  async status(@Request() req: any, @Body() dto: YtdlJobDto) {
    const userId = this.assertOwner(req);
    return ok('조회 성공', view(await this.ytdl.status(userId, dto.id)));
  }

  @Post('ticket')
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: '다운로드용 1회용 티켓 발급 (60초)' })
  async ticket(@Request() req: any, @Body() dto: YtdlJobDto) {
    const userId = this.assertOwner(req);
    return ok('발급 성공', { ticket: await this.ytdl.issueTicket(userId, dto.id) });
  }

  /** 브라우저 링크로 바로 받을 수 있게 티켓만 검증한다 (티켓은 로그인한 소유자만 발급, 1회용·60초) */
  @Get('file/:ticket')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: '티켓으로 파일 받기' })
  async file(@Param('ticket') ticket: string, @Res() res: Response) {
    const { path, name } = await this.ytdl.redeemTicket(ticket);
    res.download(path, name);
  }
}
