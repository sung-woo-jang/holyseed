import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Request,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FilesService } from '@shared/files/files.service';
import { SiteMemoService } from './site-memo.service';
import {
  CreateMaterialDto,
  CreatePresetDto,
  CreateSiteDto,
  CreateZoneDto,
  IdDto,
  ReorderDto,
  UpdateMaterialDto,
  UpdatePresetDto,
  UpdateSiteDto,
  UpdateZoneDto,
  UsageDto,
  UsagesQueryDto,
} from './dto';

const ok = (message: string, data: unknown) => ({
  success: true,
  message,
  data,
  timestamp: new Date().toISOString(),
});

/** 잡기능 「현장 자재 메모」 — 로그인한 사용자별 데이터 (소유자 전용 아님) */
@ApiTags('현장 자재 메모')
@Controller('ad/site-memo')
export class SiteMemoController {
  constructor(
    private readonly service: SiteMemoService,
    private readonly filesService: FilesService,
  ) {}

  private uid(req: { user: { userId: string | number } }): number {
    return Number(req.user.userId);
  }

  // 현장
  @Get('sites')
  @ApiOperation({ summary: '내 현장 전체 목록 (구역·자재 개수 포함)' })
  async listSites(@Request() req: any) {
    return ok('조회 성공', await this.service.listSites(this.uid(req)));
  }

  @Post('sites/create')
  @ApiOperation({ summary: '현장 만들기' })
  async createSite(@Body() dto: CreateSiteDto, @Request() req: any) {
    return ok('현장을 만들었습니다.', await this.service.createSite(dto, this.uid(req)));
  }

  @Post('sites/detail')
  @ApiOperation({ summary: '현장 상세 (구역 목록 + 구역별 자재 줄 수·다 쓴 줄 수)' })
  async siteDetail(@Body() dto: IdDto, @Request() req: any) {
    return ok('조회 성공', await this.service.siteDetail(dto.id, this.uid(req)));
  }

  @Post('sites/summary')
  @ApiOperation({ summary: '현장 요약 (자재별 미사용·사용·총 + 카톡용 텍스트)' })
  async summary(@Body() dto: IdDto, @Request() req: any) {
    return ok('조회 성공', await this.service.summary(dto.id, this.uid(req)));
  }

  @Post('sites/:id/update')
  @ApiOperation({ summary: '현장 수정 (이름·공종·주소·메모·완료 처리)' })
  async updateSite(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSiteDto, @Request() req: any) {
    return ok('수정했습니다.', await this.service.updateSite(id, dto, this.uid(req)));
  }

  @Post('sites/:id/delete')
  @ApiOperation({ summary: '현장 삭제 (구역·자재 함께)' })
  async deleteSite(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    await this.service.deleteSite(id, this.uid(req));
    return ok('삭제했습니다.', null);
  }

  // 구역
  @Post('zones/create')
  @ApiOperation({ summary: '구역 추가' })
  async createZone(@Body() dto: CreateZoneDto, @Request() req: any) {
    return ok('구역을 추가했습니다.', await this.service.createZone(dto, this.uid(req)));
  }

  @Post('zones/detail')
  @ApiOperation({ summary: '구역 상세 (자재 목록 + 자재별 미사용·사용·총)' })
  async zoneDetail(@Body() dto: IdDto, @Request() req: any) {
    return ok('조회 성공', await this.service.zoneDetail(dto.id, this.uid(req)));
  }

  @Post('zones/reorder')
  @ApiOperation({ summary: '구역 순서 변경' })
  async reorderZones(@Body() dto: ReorderDto, @Request() req: any) {
    await this.service.reorderZones(dto.ids, this.uid(req));
    return ok('순서를 바꿨습니다.', null);
  }

  @Post('zones/:id/update')
  @ApiOperation({ summary: '구역 수정 (이름·메모·사진)' })
  async updateZone(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateZoneDto, @Request() req: any) {
    return ok('수정했습니다.', await this.service.updateZone(id, dto, this.uid(req)));
  }

  @Post('zones/:id/delete')
  @ApiOperation({ summary: '구역 삭제 (자재 함께)' })
  async deleteZone(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    await this.service.deleteZone(id, this.uid(req));
    return ok('삭제했습니다.', null);
  }

  // 자재
  @Post('materials/create')
  @ApiOperation({ summary: '자재 추가' })
  async createMaterial(@Body() dto: CreateMaterialDto, @Request() req: any) {
    return ok('자재를 추가했습니다.', await this.service.createMaterial(dto, this.uid(req)));
  }

  @Post('materials/:id/update')
  @ApiOperation({ summary: '자재 수정 (이름·규격·단위·메모·사진·구역 이동. 수량을 직접 고치면 보정 기록이 남음)' })
  async updateMaterial(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateMaterialDto, @Request() req: any) {
    return ok('수정했습니다.', await this.service.updateMaterial(id, dto, this.uid(req)));
  }

  @Post('materials/:id/use')
  @ApiOperation({ summary: '자재 사용 기록 — 미사용 수량에서 amount만큼 차감' })
  async useMaterial(@Param('id', ParseIntPipe) id: number, @Body() dto: UsageDto, @Request() req: any) {
    return ok('사용을 기록했습니다.', await this.service.useMaterial(id, dto, this.uid(req)));
  }

  @Post('materials/:id/restock')
  @ApiOperation({ summary: '자재 입고 기록 — 미사용 수량에 amount만큼 추가' })
  async restockMaterial(@Param('id', ParseIntPipe) id: number, @Body() dto: UsageDto, @Request() req: any) {
    return ok('입고를 기록했습니다.', await this.service.restockMaterial(id, dto, this.uid(req)));
  }

  @Post('usages')
  @ApiOperation({ summary: '사용·입고 기록 목록 (materialId / zoneId / siteId 중 하나로 범위 지정, 최신순)' })
  async listUsages(@Body() dto: UsagesQueryDto, @Request() req: any) {
    return ok('조회 성공', await this.service.listUsages(dto, this.uid(req)));
  }

  @Post('usages/:id/undo')
  @ApiOperation({ summary: '사용·입고 기록 되돌리기 (수량 원상복구 후 기록 삭제)' })
  async undoUsage(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return ok('되돌렸습니다.', await this.service.undoUsage(id, this.uid(req)));
  }

  @Post('materials/:id/delete')
  @ApiOperation({ summary: '자재 삭제' })
  async deleteMaterial(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    await this.service.deleteMaterial(id, this.uid(req));
    return ok('삭제했습니다.', null);
  }

  // 추천 자재 목록
  @Get('presets')
  @ApiOperation({ summary: '추천 자재 목록 (처음이면 기본값 복사)' })
  async listPresets(@Request() req: any) {
    return ok('조회 성공', await this.service.listPresets(this.uid(req)));
  }

  @Post('presets/create')
  @ApiOperation({ summary: '추천 자재 추가' })
  async createPreset(@Body() dto: CreatePresetDto, @Request() req: any) {
    return ok('추가했습니다.', await this.service.createPreset(dto, this.uid(req)));
  }

  @Post('presets/reset')
  @ApiOperation({ summary: '추천 자재 목록을 기본값으로 되돌리기' })
  async resetPresets(@Request() req: any) {
    return ok('기본값으로 되돌렸습니다.', await this.service.resetPresets(this.uid(req)));
  }

  @Post('presets/:id/update')
  @ApiOperation({ summary: '추천 자재 수정 (이름·기본 단위·숨김)' })
  async updatePreset(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePresetDto, @Request() req: any) {
    return ok('수정했습니다.', await this.service.updatePreset(id, dto, this.uid(req)));
  }

  @Post('presets/:id/delete')
  @ApiOperation({ summary: '추천 자재 삭제' })
  async deletePreset(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    await this.service.deletePreset(id, this.uid(req));
    return ok('삭제했습니다.', null);
  }

  // 사진
  @Post('upload-photos')
  @UseInterceptors(FilesInterceptor('photos', 5))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: '사진 업로드 (최대 5장씩)' })
  async uploadPhotos(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files || files.length === 0) throw new BadRequestException('사진을 선택해 주세요.');
    const results = await Promise.all(files.map((f) => this.filesService.uploadImage(f, 'site-memo')));
    return ok('사진을 업로드했습니다.', {
      photos: results.map((r) => ({ filename: r.filename, path: r.path, url: r.url })),
    });
  }
}
