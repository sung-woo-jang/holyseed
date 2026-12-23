import { CronJob } from 'cron';
import { Test } from '@nestjs/testing';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { LaofusEngineService } from './engine.service';
import { DEFAULT_LEGS_CRON_ET, kstSlot, LaofusSchedulerService, LEGS_CRON_TIME_ZONE } from './scheduler.service';

describe('주문 실행 시각 — 토스 주문 시작 시각(여름 KST 09:00, 겨울 KST 10:00)', () => {
  // 서비스가 쓰는 CronJob.nextDate()를 그대로 확인한다
  const next = (from: string) => {
    jest.useFakeTimers().setSystemTime(new Date(from));
    return new CronJob(DEFAULT_LEGS_CRON_ET, () => undefined, null, false, LEGS_CRON_TIME_ZONE).nextDate().toJSDate();
  };
  afterEach(() => jest.useRealTimers());
  const iso = (kst: string) => new Date(kst).toISOString();

  it('겨울은 KST 10:00', () => {
    const at = next('2026-12-22T11:00:00+09:00');
    expect(at.toISOString()).toBe(iso('2026-12-23T10:00:00+09:00'));
    expect(kstSlot(at)).toBe('10:00');
  });

  it('여름은 KST 09:00', () => {
    const at = next('2026-07-14T12:00:00+09:00');
    expect(at.toISOString()).toBe(iso('2026-07-15T09:00:00+09:00'));
    expect(kstSlot(at)).toBe('09:00');
  });

  it('금요일 다음은 월요일 (KST 월~금)', () => {
    expect(next('2026-12-25T11:00:00+09:00').toISOString()).toBe(iso('2026-12-28T10:00:00+09:00'));
  });
});

describe('장중 취소 주문 재확인', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    jest.useRealTimers();
  });

  it('실제로 등록된 크론이 겨울 KST 00:10부터 05:30까지 30분마다 돈다', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-23T23:45:00+09:00'), doNotFake: ['nextTick', 'setImmediate'] });
    const mod = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [LaofusSchedulerService, { provide: LaofusEngineService, useValue: {} }],
    }).compile();
    await mod.init();
    const registry = mod.get(SchedulerRegistry);
    const until = new Date('2026-12-24T06:00:00+09:00').getTime();
    const slots = ['laofus-recheck-1', 'laofus-recheck-2']
      .flatMap((n) => registry.getCronJob(n).nextDates(20))
      .map((d) => d.toJSDate())
      .filter((d) => d.getTime() < until)
      .map(kstSlot);
    expect(slots).toEqual([
      ...['00:10', '00:40', '01:10', '01:40', '02:10', '02:40', '03:10', '03:40', '04:10', '04:40'],
      ...['05:10', '05:30'],
    ]);
    // 접수 10분 뒤부터 개장 전까지는 놓친 접수만 확인한다
    expect(kstSlot(new Date(mod.get(LaofusSchedulerService).getNextCatchUp()))).toBe('00:10');
    jest.setSystemTime(new Date('2026-12-24T10:00:30+09:00'));
    expect(kstSlot(registry.getCronJob('laofus-catch-up-1').nextDate().toJSDate())).toBe('10:10');
    await mod.close();
  });

  it('실주문·스케줄러가 켜져 있을 때만 다시 건다', async () => {
    const reconcileOnly = jest.fn(() => Promise.resolve([]));
    const runIfMissed = jest.fn(() => Promise.resolve());
    const svc = new LaofusSchedulerService({ reconcileOnly, runIfMissed } as never, {} as never);
    process.env.LAOFUS_LIVE = 'false';
    process.env.LAOFUS_SCHEDULER = 'true';
    await svc.recheckCanceled();
    process.env.LAOFUS_LIVE = 'true';
    process.env.LAOFUS_SCHEDULER = 'false';
    await svc.recheckCanceledLast();
    await svc.catchUpBeforeOpen();
    expect(reconcileOnly).not.toHaveBeenCalled();
    expect(runIfMissed).not.toHaveBeenCalled();
    process.env.LAOFUS_SCHEDULER = 'true';
    await svc.recheckCanceledLast();
    expect(reconcileOnly).toHaveBeenCalledWith({ replaceCanceled: true, quiet: true });
    expect(runIfMissed).toHaveBeenCalledTimes(1);
  });
});
