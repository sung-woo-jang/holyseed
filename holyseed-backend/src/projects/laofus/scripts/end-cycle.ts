/**
 * laofus 사이클 수동 종료 (새 사이클 없이) — 프롬프트로 요청해서 실행한다.
 * start-new-cycle.ts가 "종료 + 새 사이클 시작"이라면 이건 "종료만": 엔진을 멈추고 보유 주식은 팔지 않은 채
 * 기록용으로 남기며, 잔금은 VR 쪽으로 돌릴 수 있게 0으로 만든다.
 *
 * 하는 일:
 * 1. 대기(PENDING) 주문이 있으면 중단 — 먼저 `yarn laofus:cancel-order`로 정리할 것
 * 2. 현재 열려있는 사이클(endDate null 최신)을 종료 처리
 *    - endDate = 오늘(KST)
 *    - profit = (종료 시점 cash − 원금) + (남은 보유주식의 매입원가 avgPrice×quantity)
 *      ⚠ 잔금을 0으로 만들기 **전에** 계산한다 (start-new-cycle.ts와 같은 공식 — 미실현 손실은 반영되지 않음)
 * 3. engine_state 갱신
 *    - cycleDone = true → 엔진 run()은 체결 회수만 하고 "사이클 종료 상태"로 끝나 주문을 내지 않는다
 *      (보유수량 불일치 검사보다 앞이라 이후 보유 주식을 직접 팔아도 에러가 나지 않음)
 *    - cash = 0 → VR의 실제현금(계좌 예수금 − 라오어 잔금)에 자동 반영. VR 장부(Pool)는 DEPOSIT 체결로 따로 기록할 것
 *    - t / quantity / avgPrice는 그대로 유지 (보유 기록용)
 * 4. laofus.events에 종료 로그 기록(감사 추적용)
 *
 * ⚠ LAOFUS_SCHEDULER 환경변수로 끄는 방식은 쓰지 말 것 — 전체 계좌 일별 스냅샷도 같이 꺼져 VR 성과 그래프가 끊긴다.
 *
 * 실행: yarn laofus:end-cycle            (변경 예정 값만 출력, DB 변경 없음)
 *       yarn laofus:end-cycle --apply    (실제 반영)
 * 운영 DB 대상이면 NODE_ENV=production을 붙일 것 (안 주면 holyseed_dev로 감)
 */
import { NestFactory } from '@nestjs/core';
import { DataSource, IsNull } from 'typeorm';
import { AppModule } from '../../../app.module';
import { LaofusCycle } from '../entities/cycle.entity';
import { LaofusEngineState } from '../entities/engine-state.entity';
import { LaofusEvent } from '../entities/event.entity';
import { LaofusPendingOrder } from '../entities/pending-order.entity';

const SYMBOL = 'SOXL';
const round2 = (n: number) => Math.round(n * 100) / 100;

function kstDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(d);
}

async function main() {
  const apply = process.argv.includes('--apply');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const ds = app.get(DataSource);

  const cycleRepo = ds.getRepository(LaofusCycle);
  const stateRepo = ds.getRepository(LaofusEngineState);

  const pendingCount = await ds.getRepository(LaofusPendingOrder).count({ where: { status: 'PENDING' } });
  if (pendingCount > 0) {
    throw new Error(`대기(PENDING) 주문 ${pendingCount}건이 남아있습니다 — 먼저 yarn laofus:cancel-order로 정리하세요`);
  }

  const state = await stateRepo.findOne({ where: { symbol: SYMBOL } });
  if (!state) throw new Error('engine_state 없음');
  if (state.cycleDone) throw new Error('이미 종료 상태(cycle_done=true)입니다');

  const openCycle = await cycleRepo.findOne({
    where: { symbol: SYMBOL, endDate: IsNull() },
    order: { cycleNo: 'DESC' },
  });
  if (!openCycle) throw new Error('열려있는(진행 중인) 사이클이 없습니다');

  const quantity = Number(state.quantity);
  const avgPrice = Number(state.avgPrice);
  const cash = Number(state.cash);
  const principal = Number(openCycle.principal);
  const remainingCostBasis = round2(quantity * avgPrice);
  const profit = round2(cash - principal + remainingCostBasis);
  const profitPct = Math.round((profit / principal) * 1e4) / 1e4;
  const today = kstDate();

  console.log(`${apply ? '[적용]' : '[미리보기 — DB 변경 없음]'} ${SYMBOL} ${openCycle.cycleNo}차 사이클 종료`);
  console.log(`  endDate: ${today}`);
  console.log(
    `  profit: $${profit} (${(profitPct * 100).toFixed(2)}%)  = (잔금 $${cash} − 원금 $${principal}) + 보유 원가 $${remainingCostBasis}`,
  );
  console.log(
    `  engine_state: cycleDone=true, cash $${cash} → $0 (VR로 이전할 금액), 수량 ${quantity}주 @ $${avgPrice} 유지`,
  );

  if (!apply) {
    console.log('실제 반영하려면 --apply를 붙여 다시 실행하세요.');
    await app.close();
    return;
  }

  await ds.transaction(async (m) => {
    await m.getRepository(LaofusCycle).update(openCycle.id, {
      endDate: today,
      profit: String(profit),
      profitPct: String(profitPct),
    });
    await m.getRepository(LaofusEngineState).update({ symbol: SYMBOL }, { cycleDone: true, cash: '0' });
    await m.getRepository(LaofusEvent).save({
      level: 'info',
      source: 'engine',
      message:
        `수동 사이클 종료(새 사이클 없음): ${openCycle.cycleNo}차 종료(순이익 $${profit}, ${(profitPct * 100).toFixed(2)}%) — ` +
        `잔금 $${cash}은 VR로 이전(엔진 잔금 0), 보유 ${quantity}주 @ $${avgPrice}는 매도하지 않고 기록용으로 유지`,
    });
  });

  console.log('반영 완료.');
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
