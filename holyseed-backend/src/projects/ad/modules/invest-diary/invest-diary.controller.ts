import { OwnerOnly } from '@common/decorators';
import { BadRequestException, Body, Controller, Get, Post, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FilesService } from '@shared/files/files.service';
import {
  CollectDto,
  DateDto,
  HistoryDto,
  DaysQueryDto,
  SaveEntryDto,
  SymbolHistoryDto,
  UpdateSettingsDto,
} from './dto';
import { InvestDiaryService } from './invest-diary.service';
import { InvestHistoryService } from './invest-history.service';

const ok = (message: string, data: unknown) => ({
  success: true,
  message,
  data,
  timestamp: new Date().toISOString(),
});

/** 투자일기 — 소유자 전용. 라오어 모드의 '일기' 탭과 MCP가 같은 API를 쓴다 */
@ApiTags('투자일기')
@OwnerOnly()
@Controller('ad/invest-diary')
export class InvestDiaryController {
  constructor(
    private readonly service: InvestDiaryService,
    private readonly history: InvestHistoryService,
    private readonly files: FilesService,
  ) {}

  @Post('days')
  @ApiOperation({ summary: '기간별 일기·시세 요약 목록 (최신순)' })
  async days(@Body() dto: DaysQueryDto) {
    return ok('조회 성공', await this.service.getDays(dto));
  }

  @Post('day')
  @ApiOperation({ summary: '날짜 상세 — 일기 + 종목별 시세·보유 현황' })
  async day(@Body() dto: DateDto) {
    return ok('조회 성공', await this.service.getDay(dto.date));
  }

  @Post('symbol-history')
  @ApiOperation({ summary: '종목별 일별 시세 이력 (오래된 순)' })
  async symbolHistory(@Body() dto: SymbolHistoryDto) {
    return ok('조회 성공', await this.service.getSymbolHistory(dto));
  }

  @Post('entry')
  @ApiOperation({ summary: '일기 저장·수정 (하루 한 편, 생략한 필드는 그대로)' })
  async saveEntry(@Body() dto: SaveEntryDto) {
    return ok('저장되었습니다.', await this.service.saveEntry(dto));
  }

  @Post('entry/delete')
  @ApiOperation({ summary: '일기 삭제 (시세는 남음) — 앱 전용, MCP에는 노출 안 함' })
  async deleteEntry(@Body() dto: DateDto) {
    await this.service.deleteEntry(dto.date);
    return ok('삭제했습니다.', null);
  }

  @Post('upload-photos')
  @UseInterceptors(FilesInterceptor('photos', 5))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '사진 업로드 (최대 5장씩) — 받은 url을 entry의 photos에 넣는다' })
  async uploadPhotos(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files || files.length === 0) throw new BadRequestException('사진을 선택해 주세요.');
    const results = await Promise.all(files.map((f) => this.files.uploadImage(f, 'invest-diary')));
    return ok('사진을 업로드했습니다.', {
      photos: results.map((r) => ({ filename: r.filename, path: r.path, url: r.url })),
    });
  }

  @Post('collect')
  @ApiOperation({ summary: '지금 수집 (+ backfillDays로 과거 시세 채우기)' })
  async collect(@Body() dto: CollectDto) {
    return ok('수집했습니다.', await this.service.collect(dto));
  }

  @Post('history')
  @ApiOperation({
    summary: '과거 시세·보유 이력 소급 — apply 없으면 미리보기(저장 안 함), 어긋남 없이 확인된 구간만 저장',
  })
  async rebuildHistory(@Body() dto: HistoryDto) {
    return ok(dto.apply ? '소급 저장했습니다.' : '미리보기입니다. 저장하지 않았습니다.', await this.history.run(dto));
  }

  @Get('settings')
  @ApiOperation({ summary: '설정 — 수집 시각, 종목별 제외 여부, 마지막 수집 결과' })
  async settings() {
    return ok('조회 성공', await this.service.getSettings());
  }

  @Post('settings')
  @ApiOperation({ summary: '제외 종목 변경 (전체 교체)' })
  async updateSettings(@Body() dto: UpdateSettingsDto) {
    return ok('저장되었습니다.', await this.service.updateSettings(dto.excludedSymbols));
  }
}
