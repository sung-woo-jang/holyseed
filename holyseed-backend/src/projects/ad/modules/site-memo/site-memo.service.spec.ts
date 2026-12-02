import { ForbiddenException } from '@nestjs/common';
import { SiteMemoService } from './site-memo.service';
import { MaterialStatus, SiteStatus, SiteWorkType } from './entities';

const site = { id: 1, userId: 7, name: '계산동 ○○아파트', workType: SiteWorkType.ROOF, status: SiteStatus.ACTIVE };
const zones = [
  { id: 10, siteId: 1, name: '옥상 A', sortOrder: 0 },
  { id: 11, siteId: 1, name: '옥상 B', sortOrder: 1 },
];
const mats = [
  { id: 1, zoneId: 10, name: '우레탄 중도', unit: '통', quantity: 10, status: MaterialStatus.NEW, memo: null },
  { id: 2, zoneId: 10, name: '우레탄 중도', unit: '통', quantity: 2, status: MaterialStatus.IN_USE, memo: null },
  { id: 3, zoneId: 11, name: '우레탄 중도', unit: '통', quantity: 2, status: MaterialStatus.NEW, memo: null },
  { id: 4, zoneId: 11, name: '우레탄 상도', unit: '통', quantity: 1, status: MaterialStatus.DAMAGED, memo: '굳음' },
  { id: 5, zoneId: 11, name: '신너', unit: '말', quantity: 0.5, status: MaterialStatus.LEFTOVER, memo: null },
];

function build(siteOverride: Partial<typeof site> = {}) {
  const siteRepo = { findOne: jest.fn().mockResolvedValue({ ...site, ...siteOverride }) };
  const zoneRepo = { find: jest.fn().mockResolvedValue(zones) };
  const matRepo = { find: jest.fn().mockResolvedValue(mats) };
  return new SiteMemoService({} as never, siteRepo as never, zoneRepo as never, matRepo as never, {} as never);
}

describe('SiteMemoService', () => {
  it('요약: 자재+단위로 합산하고 상태별 개수·불량 줄을 만든다', async () => {
    const r = await build().summary(1, 7);
    const mid = r.items.find((i) => i.name === '우레탄 중도')!;
    expect(mid.total).toBe(14);
    expect(mid.byStatus[MaterialStatus.NEW]).toBe(12);
    expect(mid.byStatus[MaterialStatus.IN_USE]).toBe(2);
    expect(mid.zones.map((z) => z.zoneName)).toEqual(['옥상 A', '옥상 B']);
    expect(r.damaged).toHaveLength(1);
    expect(r.zoneTotals).toEqual([
      { zoneId: 10, name: '옥상 A', count: 2 },
      { zoneId: 11, name: '옥상 B', count: 3 },
    ]);
  });

  it('요약 텍스트: 불량 경고, 자재별 줄, 구역별 개수, 소수 수량', async () => {
    const { text } = await build().summary(1, 7);
    expect(text).toContain('[계산동 ○○아파트 · 옥상방수]');
    expect(text).toContain('⚠ 불량·파손: 우레탄 상도 1통 (옥상 B)');
    expect(text).toContain('■ 우레탄 중도  미개봉 12통 / 사용 중 2통');
    expect(text).toContain('■ 신너  잔량 0.5말');
    expect(text).toContain('구역별: 옥상 A 2개 · 옥상 B 3개');
  });

  it('다른 사용자의 현장은 접근할 수 없다', async () => {
    await expect(build().summary(1, 999)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
