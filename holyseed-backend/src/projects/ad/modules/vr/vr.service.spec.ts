import { VrFill, VrFillKind } from './entities/vr-fill.entity';
import { VrService } from './vr.service';

type Row = Partial<VrFill> & { id?: number };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 메모리 저장소 — 조회는 복사본을 주므로 save하지 않은 변경은 남지 않는다 */
function make(rows: Row[], opts: { priceSource?: 'CLOSE' | 'LIVE' } = {}) {
  const db = clone(rows) as VrFill[];
  const cycle = { cycleNo: 14, startDate: '2026-12-21', endDate: '2027-01-01', vValue: 6483.73, isClosed: false };
  const cycles: Array<Record<string, unknown>> = [cycle];
  const asc = () =>
    clone(db).sort((a, b) => a.fillDate.localeCompare(b.fillDate) || (a.id as number) - (b.id as number));
  const fillRepo = {
    createQueryBuilder: () => {
      let desc = false;
      const qb = {
        orderBy: (_: string, d: string) => ((desc = d === 'DESC'), qb),
        addOrderBy: () => qb,
        getMany: () => Promise.resolve(desc ? asc().reverse() : asc()),
        getOne: () => Promise.resolve(asc().pop() ?? null),
      };
      return qb;
    },
    create: (x: Row) => ({ ...x }),
    find: () => Promise.resolve([]),
    save: jest.fn((x: VrFill | VrFill[]) => {
      for (const f of Array.isArray(x) ? x : [x]) {
        f.id ??= Math.max(0, ...db.map((d) => d.id as number)) + 1;
        const at = db.findIndex((d) => d.id === f.id);
        if (at >= 0) db[at] = clone(f);
        else db.push(clone(f));
      }
      return Promise.resolve(x);
    }),
  };
  const cycleRepo = {
    findOne: () => Promise.resolve(cycles.find((c) => !c.isClosed) ?? null),
    create: (x: Record<string, unknown>) => ({ ...x }),
    save: jest.fn((c: Record<string, unknown>) => {
      if (!cycles.includes(c)) cycles.push(c);
      return Promise.resolve(c);
    }),
  };
  const settings = { gFactor: 10, bandPct: 15, depositAmount: 250, poolLimitPct: 75, ladderSteps: 3, ladderStepPct: 1 };
  const svc = new VrService(
    { findOne: () => Promise.resolve(settings) } as never,
    cycleRepo as never,
    fillRepo as never,
    { create: (x: unknown) => x, save: () => Promise.resolve() } as never,
    {
      resolvePrice: () => Promise.resolve({ price: 50, date: '2026-12-31', source: opts.priceSource ?? 'CLOSE' }),
    } as never,
  );
  return { svc, db, fillRepo, cycleRepo, asc };
}

const base: Row = {
  id: 1,
  fillDate: '2026-12-21',
  kind: VrFillKind.DEPOSIT,
  price: 250,
  quantity: 0,
  poolAfter: 436.46,
  qtyAfter: 121,
  avgPriceAfter: 64.3072,
};
/** 새 사이클 시작일(1/4)보다 뒤에 이미 체결된 매수 */
const lateBuy: Row = {
  id: 2,
  fillDate: '2027-01-05',
  kind: VrFillKind.BUY,
  price: 45.55,
  quantity: 1,
  poolAfter: 390.91,
  qtyAfter: 122,
  avgPriceAfter: 64.1535,
};

describe('VrService — 과거 날짜 체결', () => {
  it('늦은 V 갱신: 뒤 날짜 체결이 있어도 적립금이 Pool에 들어간다', async () => {
    const { svc } = make([base, lateBuy]);
    const { newCycle } = await svc.rollover({});
    const state = await svc.getState();
    expect(newCycle.startDate).toBe('2027-01-04');
    expect(newCycle.poolStart).toBe(640.91);
    expect(state).toMatchObject({ pool: 640.91, quantity: 122 });
  });

  it('이른 날짜 매수를 넣으면 뒤 체결의 Pool·보유·평단까지 다시 계산한다', async () => {
    const { svc, asc } = make([base, lateBuy]);
    await svc.createFill({ fillDate: '2026-12-28', kind: VrFillKind.BUY, price: 50, quantity: 2 });
    expect(asc().map((f) => [f.fillDate, f.poolAfter, f.qtyAfter])).toEqual([
      ['2026-12-21', 436.46, 121],
      ['2026-12-28', 336.46, 123],
      ['2027-01-05', 290.91, 124],
    ]);
  });

  it('같은 날이거나 뒤 날짜면 기존처럼 끝에 붙인다', async () => {
    const { svc, fillRepo } = make([base, lateBuy]);
    await svc.createFill({ fillDate: '2027-01-05', kind: VrFillKind.SELL, price: 60, quantity: 1 });
    expect(fillRepo.save).toHaveBeenCalledTimes(1);
    expect(await svc.getState()).toMatchObject({ pool: 450.91, quantity: 121 });
  });

  it('다시 계산하다 보유보다 많이 팔게 되면 아무것도 저장하지 않는다', async () => {
    const sellAll: Row = { ...lateBuy, kind: VrFillKind.SELL, quantity: 121, poolAfter: 5948.01, qtyAfter: 0 };
    const { svc, fillRepo } = make([base, sellAll]);
    await expect(
      svc.createFill({ fillDate: '2026-12-28', kind: VrFillKind.SELL, price: 60, quantity: 1 }),
    ).rejects.toThrow('보유수량');
    expect(fillRepo.save).not.toHaveBeenCalled();
  });
});

describe('VrService.rollover — 평가금 E', () => {
  it('종가 확정 전에는 자동 갱신을 거부하고 아무것도 바꾸지 않는다', async () => {
    const { svc, fillRepo, cycleRepo } = make([base], { priceSource: 'LIVE' });
    await expect(svc.rollover({})).rejects.toThrow('종가가 아직 확정되지 않았어요');
    expect(fillRepo.save).not.toHaveBeenCalled();
    expect(cycleRepo.save).not.toHaveBeenCalled();
  });

  it('평가금을 직접 넣으면 진행한다', async () => {
    const { svc } = make([base], { priceSource: 'LIVE' });
    const { newCycle } = await svc.rollover({ lastEvaluation: 6000 });
    expect(newCycle.evaluationInput).toBe(6000);
  });
});
