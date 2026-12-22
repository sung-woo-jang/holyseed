import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VrSetting, VrCycle, VrFill, VrFillKind, VrEvent } from './entities';
import { CreateFillDto, CreateCycleDto, RolloverCycleDto, UpdateSettingsDto } from './dto/request';
import {
  buildVCalc,
  computeBand,
  computeV2Skill,
  nextMonday,
  fridayAfterTwoWeeks,
  ladderStepsFor,
  lotSizeFor,
  type VCalc,
} from './core';
import { VrEvaluationService } from './services/vr-evaluation.service';

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface NextV {
  formula: 'SKILL';
  v1: number;
  pool: number;
  g: number;
  deposit: number;
  /** 마지막 평가금 E */
  evaluation: number;
  eSource: 'AUTO' | 'MANUAL';
  quantity: number;
  price: number | null;
  priceDate: string | null;
  priceSource: 'CLOSE' | 'LIVE' | null;
  poolTerm: number;
  evalTerm: number;
  v2: number;
}
const round4 = (n: number) => Math.round(n * 10000) / 10000;

interface FillState {
  pool: number;
  quantity: number;
  avgPrice: number;
}

function stateAfter(f: VrFill): FillState {
  return { pool: f.poolAfter, quantity: f.qtyAfter, avgPrice: f.avgPriceAfter };
}

@Injectable()
export class VrService {
  constructor(
    @InjectRepository(VrSetting)
    private readonly settingRepo: Repository<VrSetting>,
    @InjectRepository(VrCycle)
    private readonly cycleRepo: Repository<VrCycle>,
    @InjectRepository(VrFill)
    private readonly fillRepo: Repository<VrFill>,
    @InjectRepository(VrEvent)
    private readonly eventRepo: Repository<VrEvent>,
    private readonly evaluation: VrEvaluationService,
  ) {}

  // ==================== Settings ====================

  async getSettings(): Promise<VrSetting> {
    let settings = await this.settingRepo.findOne({ where: {}, order: { id: 'ASC' } });
    if (!settings) {
      settings = await this.settingRepo.save(this.settingRepo.create({}));
    }
    return settings;
  }

  async updateSettings(dto: UpdateSettingsDto): Promise<VrSetting> {
    const settings = await this.getSettings();
    Object.assign(settings, dto);
    return this.settingRepo.save(settings);
  }

  // ==================== State ====================

  async getState() {
    const settings = await this.getSettings();
    const currentCycle = await this.cycleRepo.findOne({
      where: { isClosed: false },
      order: { cycleNo: 'DESC' },
    });
    const lastFill = await this.fillRepo
      .createQueryBuilder('f')
      .orderBy('f.fill_date', 'DESC')
      .addOrderBy('f.id', 'DESC')
      .getOne();

    const pool = lastFill?.poolAfter ?? currentCycle?.poolStart ?? 0;
    const quantity = lastFill?.qtyAfter ?? 0;
    const avgPrice = lastFill?.avgPriceAfter ?? 0;

    const v = currentCycle?.vValue ?? 0;
    const { minBand, maxBand } = computeBand(v, settings.bandPct);

    return {
      settings,
      cycle: currentCycle,
      nextRenewalDate: currentCycle ? nextMonday(currentCycle.endDate) : null,
      pool: round2(pool),
      quantity,
      avgPrice: round4(avgPrice),
      vValue: v,
      minBand,
      maxBand,
      usablePool: currentCycle
        ? round2(pool - (currentCycle.poolStart * (100 - settings.poolLimitPct)) / 100)
        : round2(pool * (settings.poolLimitPct / 100)),
      /** 예약 계단 — 칸 수와 지금 보유 기준 칸당 수량 (엔진과 같은 계산) */
      ladderSteps: ladderStepsFor(settings),
      ladderLot: lotSizeFor(quantity, settings.ladderStepPct),
      ...(await this.getPrincipalSummary()),
    };
  }

  /**
   * initialCapital = 최초 DEPOSIT 체결액(2026-06-03, $5217.62) — 계좌 개설 이래 처음 넣은 금액.
   * investedPrincipal(누적 입금액) = DEPOSIT 체결 전체 합계.
   * 증권 계좌는 처음부터 계속 동일(바뀐 건 기록용 앱뿐)이라 최초입금을 제외할 이유가 없음 — 보유수량/
   * 평가금/총자산이 항상 계좌 전체(최초 매수분 포함) 기준인 것과 정합을 맞추기 위해 투자원금도 전체
   * 누적입금 기준으로 계산해야 총손익이 정확해진다.
   */
  private async getPrincipalSummary(): Promise<{ initialCapital: number; investedPrincipal: number }> {
    const deposits = await this.fillRepo.find({
      where: { kind: VrFillKind.DEPOSIT },
      order: { fillDate: 'ASC', id: 'ASC' },
    });
    const initialCapital = deposits.length ? Number(deposits[0].amount) : 0;
    const investedPrincipal = deposits.reduce((sum, d) => sum + Number(d.amount), 0);
    return {
      initialCapital: round2(initialCapital),
      investedPrincipal: round2(investedPrincipal),
    };
  }

  // ==================== Fills ====================

  async findAllFills(): Promise<VrFill[]> {
    return this.fillRepo.createQueryBuilder('f').orderBy('f.fill_date', 'DESC').addOrderBy('f.id', 'DESC').getMany();
  }

  async createFill(dto: CreateFillDto): Promise<VrFill> {
    const currentCycle = await this.cycleRepo.findOne({ where: { isClosed: false }, order: { cycleNo: 'DESC' } });
    if (!currentCycle) {
      throw new BadRequestException('진행 중인 사이클이 없습니다. 사이클을 먼저 등록하세요.');
    }

    const lastFill = await this.fillRepo
      .createQueryBuilder('f')
      .orderBy('f.fill_date', 'DESC')
      .addOrderBy('f.id', 'DESC')
      .getOne();

    // 이미 기록된 체결보다 이른 날짜면(늦은 V 갱신의 적립금 등) 중간에 끼워 뒤 체결의 스냅샷까지 다시 계산한다
    if (lastFill && dto.fillDate < lastFill.fillDate) return this.insertPastFill(dto, currentCycle.cycleNo);

    const snapshot = this.applyFill(
      {
        pool: lastFill?.poolAfter ?? currentCycle.poolStart,
        quantity: lastFill?.qtyAfter ?? 0,
        avgPrice: lastFill?.avgPriceAfter ?? 0,
      },
      dto,
    );

    const fill = this.fillRepo.create({
      fillDate: dto.fillDate,
      kind: dto.kind,
      price: dto.price,
      quantity: dto.quantity,
      note: dto.note ?? null,
      cycleNo: currentCycle.cycleNo,
      ...snapshot,
    });
    return this.fillRepo.save(fill);
  }

  /** 과거 날짜 체결 추가 — 계산이 모두 끝난 뒤 한 번에 저장하므로 중간에 실패하면 아무것도 바뀌지 않는다 */
  private async insertPastFill(dto: CreateFillDto, cycleNo: number): Promise<VrFill> {
    const fills = await this.findFillsAsc();
    const at = fills.filter((f) => f.fillDate <= dto.fillDate).length;
    const prev = fills[at - 1];
    const later = fills.slice(at);
    const fill = this.fillRepo.create({
      fillDate: dto.fillDate,
      kind: dto.kind,
      price: dto.price,
      quantity: dto.quantity,
      note: dto.note ?? null,
      cycleNo,
    });
    this.replay(prev ? stateAfter(prev) : await this.openingState(), [fill, ...later]);
    // 배열 저장은 한 트랜잭션으로 처리된다
    await this.fillRepo.save([fill, ...later]);
    return fill;
  }

  private applyFill(prev: FillState, fill: { kind: VrFillKind; price: number; quantity: number }) {
    // 적립금: Pool만 증가, 수량/평단 유지
    if (fill.kind === VrFillKind.DEPOSIT) {
      const deposit = round2(fill.price);
      return {
        amount: deposit,
        poolChange: deposit,
        poolAfter: round2(prev.pool + deposit),
        qtyAfter: prev.quantity,
        avgPriceAfter: prev.avgPrice,
      };
    }

    if (fill.quantity < 1) {
      throw new BadRequestException('매수/매도 수량은 1 이상이어야 합니다.');
    }

    const amount = round2(fill.price * fill.quantity);
    const isSell = fill.kind === VrFillKind.SELL;

    if (isSell && fill.quantity > prev.quantity) {
      throw new BadRequestException(`보유수량(${prev.quantity})보다 많이 매도할 수 없습니다.`);
    }

    const poolChange = isSell ? amount : -amount;
    const qtyAfter = isSell ? prev.quantity - fill.quantity : prev.quantity + fill.quantity;

    // 평단: 매수 시 가중평균, 매도 시 유지 (전량 매도 시 0)
    let avgPriceAfter = prev.avgPrice;
    if (!isSell) {
      avgPriceAfter = round4((prev.avgPrice * prev.quantity + amount) / qtyAfter);
    } else if (qtyAfter === 0) {
      avgPriceAfter = 0;
    }

    return {
      amount,
      poolChange: round2(poolChange),
      poolAfter: round2(prev.pool + poolChange),
      qtyAfter,
      avgPriceAfter,
    };
  }

  async deleteFill(id: number): Promise<void> {
    const fill = await this.fillRepo.findOne({ where: { id } });
    if (!fill) throw new NotFoundException('체결을 찾을 수 없습니다.');
    await this.fillRepo.remove(fill);
    await this.recalcSnapshots();
  }

  /** 전체 체결을 날짜순 재적용해 스냅샷 재계산 */
  private async recalcSnapshots(): Promise<void> {
    const fills = await this.findFillsAsc();
    this.replay(await this.openingState(), fills);
    await this.fillRepo.save(fills);
  }

  private findFillsAsc(): Promise<VrFill[]> {
    return this.fillRepo.createQueryBuilder('f').orderBy('f.fill_date', 'ASC').addOrderBy('f.id', 'ASC').getMany();
  }

  private async openingState(): Promise<FillState> {
    const firstCycle = await this.cycleRepo.findOne({ where: {}, order: { cycleNo: 'ASC' } });
    return { pool: firstCycle?.poolStart ?? 0, quantity: 0, avgPrice: 0 };
  }

  /** 날짜순 체결에 스냅샷을 차례로 채운다 (저장은 하지 않음) */
  private replay(start: FillState, fills: VrFill[]): void {
    let state = start;
    for (const fill of fills) {
      Object.assign(fill, this.applyFill(state, fill));
      state = stateAfter(fill);
    }
  }

  // ==================== Cycles ====================

  async findAllCycles(): Promise<
    Array<VrCycle & { minBand: number; maxBand: number; tradeAmount: number; vCalc: VCalc }>
  > {
    const [settings, cycles, tradeAmounts] = await Promise.all([
      this.getSettings(),
      this.cycleRepo.find({ order: { cycleNo: 'DESC' } }),
      this.fillRepo
        .createQueryBuilder('f')
        .select('f.cycleNo', 'cycleNo')
        .addSelect('SUM(f.amount)', 'total')
        .where('f.kind IN (:...kinds)', { kinds: [VrFillKind.INITIAL_BUY, VrFillKind.BUY, VrFillKind.SELL] })
        .groupBy('f.cycleNo')
        .getRawMany<{ cycleNo: number; total: string }>(),
    ]);

    const tradeAmountByCycle = new Map(tradeAmounts.map((t) => [t.cycleNo, round2(Number(t.total))]));

    return cycles.map((cycle) => ({
      ...cycle,
      ...computeBand(cycle.vValue, settings.bandPct),
      tradeAmount: tradeAmountByCycle.get(cycle.cycleNo) ?? 0,
      vCalc: buildVCalc(cycle),
    }));
  }

  async createCycle(dto: CreateCycleDto): Promise<VrCycle> {
    const existing = await this.cycleRepo.findOne({ where: { cycleNo: dto.cycleNo } });
    if (existing) throw new BadRequestException('이미 존재하는 사이클 번호입니다.');

    const settings = await this.getSettings();
    const open = await this.cycleRepo.findOne({ where: { isClosed: false }, order: { cycleNo: 'DESC' } });
    // 열린 사이클이 있으면 그 종료 Pool과 V를 새 사이클의 산출 입력으로 남긴다 (V는 직접 입력이라 공식 대비 대조용)
    const pool = open ? (await this.getState()).pool : null;

    // 새 사이클 등록 시 기존 열린 사이클은 닫음
    if (open) {
      open.poolEnd = open.poolEnd ?? pool;
      open.isClosed = true;
      await this.cycleRepo.save(open);
    }
    await this.cycleRepo.update({ isClosed: false }, { isClosed: true });

    const cycle = this.cycleRepo.create({
      ...dto,
      depositAmount: dto.depositAmount ?? settings.depositAmount,
      isClosed: false,
      calcSource: 'MANUAL',
      ...(open
        ? { prevVValue: open.vValue, poolInput: pool, gFactor: settings.gFactor, bandPct: settings.bandPct }
        : {}),
    });
    return this.cycleRepo.save(cycle);
  }

  /** 실력공식으로 다음 V를 계산 — E는 직접 입력값, 없으면 보유수량 × (종료일 종가 | 현재가) */
  private async calcNextV(
    cycle: VrCycle,
    state: { pool: number; quantity: number },
    settings: VrSetting,
    deposit: number,
    lastEvaluation?: number,
  ): Promise<NextV> {
    let price: number | null = null;
    let priceDate: string | null = null;
    let priceSource: 'CLOSE' | 'LIVE' | null = null;
    let evaluation = lastEvaluation;
    if (evaluation === undefined) {
      try {
        const p = await this.evaluation.resolvePrice(cycle.endDate);
        price = p.price;
        priceDate = p.date;
        priceSource = p.source;
        evaluation = round2(state.quantity * p.price);
      } catch {
        throw new BadRequestException(
          '마지막 평가금(E)에 쓸 TQQQ 가격을 불러오지 못했어요. 잠시 후 다시 시도하거나 평가금을 직접 입력해 주세요.',
        );
      }
    }
    const v1 = cycle.vValue;
    const g = settings.gFactor;
    return {
      formula: 'SKILL',
      v1,
      pool: state.pool,
      g,
      deposit,
      evaluation,
      eSource: lastEvaluation === undefined ? 'AUTO' : 'MANUAL',
      quantity: state.quantity,
      price,
      priceDate,
      priceSource,
      poolTerm: round2(state.pool / g),
      evalTerm: round2((evaluation - v1) / (2 * Math.sqrt(g))),
      v2: computeV2Skill(v1, state.pool, g, evaluation, deposit),
    };
  }

  /** 지금 갱신하면 나올 다음 V (화면 미리보기용) — 진행 중 사이클이 없거나 가격을 못 구하면 null */
  async getNextV(): Promise<NextV | null> {
    const cycle = await this.cycleRepo.findOne({ where: { isClosed: false }, order: { cycleNo: 'DESC' } });
    if (!cycle) return null;
    const [settings, state] = await Promise.all([this.getSettings(), this.getState()]);
    try {
      return await this.calcNextV(cycle, state, settings, settings.depositAmount);
    } catch {
      return null;
    }
  }

  /** V 갱신일 처리: 현 사이클 종료 → V₂ 계산 → 새 사이클 시작 */
  async rollover(dto: RolloverCycleDto) {
    const current = await this.cycleRepo.findOne({ where: { isClosed: false }, order: { cycleNo: 'DESC' } });
    if (!current) throw new BadRequestException('진행 중인 사이클이 없습니다.');

    const settings = await this.getSettings();
    const state = await this.getState();
    const deposit = dto.deposit ?? settings.depositAmount;

    // 평가금(E)을 못 구하면 아무것도 바꾸지 않고 중단 — 기본공식으로 몰래 대체하지 않는다
    const next = await this.calcNextV(current, state, settings, deposit, dto.lastEvaluation);
    if (next.eSource === 'AUTO' && next.priceSource !== 'CLOSE') {
      throw new BadRequestException(
        `사이클 종료일(${current.endDate}) 종가가 아직 확정되지 않았어요. 종료 다음 날 오전 10시 이후에 다시 해 주세요.`,
      );
    }
    const v2 = next.v2;

    current.poolEnd = state.pool;
    current.isClosed = true;
    await this.cycleRepo.save(current);

    const startDate = dto.newStartDate ?? nextMonday(current.endDate);
    const newCycle = this.cycleRepo.create({
      cycleNo: current.cycleNo + 1,
      startDate,
      endDate: fridayAfterTwoWeeks(startDate),
      vValue: v2,
      poolStart: round2(state.pool + deposit),
      depositAmount: deposit,
      isClosed: false,
      prevVValue: current.vValue,
      poolInput: state.pool,
      evaluationInput: next.evaluation,
      gFactor: settings.gFactor,
      bandPct: settings.bandPct,
      calcSource: 'ROLLOVER',
      rolledAt: new Date(),
    });
    const saved = await this.cycleRepo.save(newCycle);

    // 적립금을 DEPOSIT 체결로 기록 — Pool 스냅샷 흐름에 반영
    if (deposit > 0) {
      await this.createFill({
        fillDate: startDate,
        kind: VrFillKind.DEPOSIT,
        price: deposit,
        quantity: 0,
        note: `${saved.cycleNo}사이클 V갱신 적립금`,
      });
    }

    await this.logRollover(
      `V 갱신(실력공식): 사이클 ${current.cycleNo}→${saved.cycleNo}, V ${current.vValue} + Pool ${state.pool} ÷ G ${settings.gFactor} + (E ${next.evaluation} − V) ÷ 2√G + 적립금 ${deposit} = ${v2} (E=${next.eSource === 'MANUAL' ? '직접 입력' : `${state.quantity}주 × $${next.price}${next.priceDate ? ` ${next.priceDate} 종가` : ' 현재가'}`})`,
    );

    return { closedCycle: current, newCycle: saved };
  }

  /** 갱신 기록 실패가 V 갱신 자체를 막지 않도록 삼킨다 */
  private async logRollover(message: string) {
    try {
      await this.eventRepo.save(this.eventRepo.create({ level: 'info', source: 'rollover', message }));
    } catch {
      // 로그 전용
    }
  }
}
