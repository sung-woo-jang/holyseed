import { CronJob } from 'cron';
import { DEFAULT_LEGS_CRON_ET, kstSlot, LEGS_CRON_TIME_ZONE } from './scheduler.service';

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
