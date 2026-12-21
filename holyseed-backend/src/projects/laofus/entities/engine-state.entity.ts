import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** 무매 엔진 현재 상태 (symbol당 1행). 잔금(cash)은 무매 원장 기준 — 계좌 예수금 아님 */
@Entity('engine_state', { schema: 'laofus' })
export class LaofusEngineState {
  @PrimaryColumn({ length: 10 })
  symbol: string;

  @Column({ name: 't_value', type: 'decimal', precision: 10, scale: 4 })
  t: string;

  @Column({ type: 'decimal', precision: 18, scale: 6 })
  quantity: string;

  @Column({ name: 'avg_price', type: 'decimal', precision: 18, scale: 4 })
  avgPrice: string;

  @Column({ type: 'decimal', precision: 18, scale: 2 })
  cash: string;

  @Column({ type: 'decimal', precision: 18, scale: 2 })
  principal: string;

  @Column({ name: 'cycle_no', type: 'int' })
  cycleNo: number;

  @Column({ name: 'cycle_done', default: false })
  cycleDone: boolean;

  /**
   * 일시정지 — true면 엔진 run()은 체결 회수(reconcile)만 하고 새 주문을 내지 않는다.
   * 스케줄러·계좌 일별 스냅샷은 그대로 돈다. 앱 운영 화면(/api/laofus/ops)에서 켜고 끈다.
   */
  @Column({ default: false })
  paused: boolean;

  /**
   * 매매 모드 — normal(일반모드) | reverse(소진 후 리버스모드, 방법론 "2.소진후 리버스모드").
   * 리버스에서 매도하면 T가 19 아래로 내려가도 리버스가 이어지므로 T로 판별하지 않고 따로 둔다.
   */
  @Column({ length: 10, default: 'normal' })
  mode: string;

  /** 리버스 첫날 무조건 매도(보유÷10)가 체결됐는지 — 체결 전까지는 매일 첫매도만 다시 걸고 매수는 하지 않는다 */
  @Column({ name: 'reverse_first_sold', default: false })
  reverseFirstSold: boolean;

  /**
   * 모드 전환 확인 대기 — 'enter-reverse'(T>19 소진) | 'exit-reverse'(종가 > 평단×0.8) | null.
   * 값이 있으면 엔진은 체결 회수만 하고 새 주문을 내지 않는다. 앱 운영 화면에서 확인하면 지워진다(도입 방식 B).
   */
  @Column({ name: 'mode_prompt', type: 'varchar', length: 20, nullable: true })
  modePrompt: string | null;

  /** @deprecated 20분할 온주 LOC 전환 이후 미사용 — lastBuyDecisionUsDate/lastSellDecisionUsDate로 분리됨. 과거 데이터 보존용으로 컬럼만 유지 */
  @Column({ name: 'last_decision_us_date', type: 'varchar', length: 10, nullable: true })
  lastDecisionUsDate: string | null;

  /** 마지막으로 매수 LOC를 접수한 미국 거래일 (YYYY-MM-DD) — 당일 중복 접수 방지용 */
  @Column({ name: 'last_buy_decision_us_date', type: 'varchar', length: 10, nullable: true })
  lastBuyDecisionUsDate: string | null;

  /** 마지막으로 매도 LOC를 접수한 미국 거래일 (YYYY-MM-DD) — 당일 중복 접수 방지용 */
  @Column({ name: 'last_sell_decision_us_date', type: 'varchar', length: 10, nullable: true })
  lastSellDecisionUsDate: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;
}
