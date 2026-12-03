import { Body, Controller, Get, Post, Query, Sse, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { OwnerOnly, Public } from '@common/decorators';
import { LaofusKeyGuard } from './laofus-key.guard';
import { LaofusStatusService } from './services/status.service';
import { LaofusLiveService } from './services/live.service';
import { LaofusLedgerService } from './services/ledger.service';
import { LaofusEngineService } from './services/engine.service';
import { LaofusRunRequestDto } from './dto/run-request.dto';

function ok<T>(data: T, message = '조회 성공') {
  return { success: true, message, data, timestamp: new Date().toISOString() };
}

@ApiTags('LAOFUS 무한매수법')
@OwnerOnly({ legacyPublic: true })
@Controller('laofus')
export class LaofusController {
  constructor(
    private readonly status: LaofusStatusService,
    private readonly live: LaofusLiveService,
    private readonly ledger: LaofusLedgerService,
    private readonly engine: LaofusEngineService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: '엔진 상태 + 사이클/거래 + 이벤트 + 시장 캘린더' })
  async getStatus() {
    return ok(await this.status.getStatus());
  }

  @Get('price')
  @ApiOperation({ summary: 'SOXL 현재가 (60초 캐시)' })
  async getPrice() {
    return ok(await this.status.getPrice());
  }

  @Get('live')
  @ApiOperation({
    summary: '시세 탭 — 3종목 실시간 시세(5초) + 보유·미체결 주문과 현재가 대비 거리 + 장 상태 (읽기 전용)',
  })
  async getLive() {
    return ok(await this.live.getLive());
  }

  @Get('candles')
  @ApiOperation({ summary: 'SOXL 캔들 (range: 1m|3m|all|intraday, 5분 캐시)' })
  async getCandles(@Query('range') range = '3m') {
    return ok(await this.status.getCandles(range));
  }

  @Get('order-log')
  @ApiOperation({ summary: '엔진이 낸 주문 이력 (체결 상세 화면용 — 체결/미체결/거부, 읽기 전용)' })
  async getOrderLog() {
    return ok(await this.status.getOrderLog());
  }

  @Get('account')
  @ApiOperation({ summary: '실계좌 (보유 전체 + 예수금 + 환율, 60초 캐시)' })
  async getAccount() {
    return ok(await this.status.getAccount());
  }

  @Get('orders')
  @ApiOperation({ summary: '주문 내역 (OPEN 전체 + CLOSED 최근 20건, 60초 캐시)' })
  async getOrders() {
    return ok(await this.status.getOrders());
  }

  @Get('ledger')
  @ApiOperation({
    summary: '토스증권 원장 기반 넣은 돈·평가액·총손익 + 손익 구성 + 월별 입출금 + 종목별 실현손익 (읽기 전용)',
  })
  async getLedger() {
    return ok(await this.ledger.getSummary());
  }

  @Get('account-snapshots')
  @ApiOperation({ summary: '실계좌 일별 총자산 스냅샷 이력 (날짜 오름차순)' })
  async getAccountSnapshots() {
    return ok(await this.status.getAccountSnapshots());
  }

  @Get('asset-trend')
  @ApiOperation({ summary: '라오어(SOXL)+VR(TQQQ) 결합 일별 평가금·원금 추이 (날짜 오름차순)' })
  async getAssetTrend() {
    return ok(await this.status.getAssetTrend());
  }

  @Post('account-snapshot/run')
  @ApiOperation({ summary: '오늘자 실계좌 스냅샷 즉시 기록/재기록 (조회만 — 주문 없음, 소유자 로그인 필요)' })
  async runAccountSnapshot() {
    return ok(await this.engine.captureAccountSnapshot(), '스냅샷 기록 완료');
  }

  @Get('order')
  @ApiOperation({ summary: '주문 단건 상세 (orderId 쿼리, 거래 상세 페이지용)' })
  async getOrder(@Query('orderId') orderId = '') {
    return ok(await this.status.getOrder(orderId));
  }

  @Get('events')
  @ApiOperation({ summary: '이벤트 페이지네이션 (cursor, level)' })
  async getEvents(@Query('cursor') cursor = '0', @Query('level') level = 'all') {
    return ok(await this.status.getEvents(Number(cursor) || 0, level));
  }

  @Post('run')
  @Public() // 서버 키(X-Laofus-Key)만으로 호출 — 운영 스크립트용
  @UseGuards(LaofusKeyGuard)
  @ApiOperation({ summary: '엔진 수동 실행 (live=false면 dry-run, force로 시간창 생략)' })
  async run(@Body() dto: LaofusRunRequestDto) {
    const lines = await this.engine.run({
      live: dto.live === true,
      force: true, // 수동 실행은 항상 시간창 생략
      injectedPrice: typeof dto.price === 'number' && dto.live !== true ? dto.price : null,
    });
    return ok({ lines }, '실행 완료');
  }

  @Sse('stream')
  stream(): Observable<MessageEvent> {
    return new Observable((subscriber) => {
      let lastSig = '';
      let closed = false;
      let lastBeat = Date.now();

      const tick = async () => {
        try {
          const sig = await this.status.getChangeSignature();
          if (sig !== lastSig) {
            lastSig = sig;
            const data = await this.status.getStatus();
            subscriber.next({ type: 'status', data: JSON.stringify(data) } as MessageEvent);
            lastBeat = Date.now();
          } else if (Date.now() - lastBeat > 30_000) {
            subscriber.next({
              type: 'heartbeat',
              data: JSON.stringify({ now: new Date().toISOString() }),
            } as MessageEvent);
            lastBeat = Date.now();
          }
        } catch {
          /* 다음 틱에 재시도 */
        }
        if (!closed) timer = setTimeout(tick, 2000);
      };

      let timer = setTimeout(tick, 0);
      return () => {
        closed = true;
        clearTimeout(timer);
      };
    });
  }
}
