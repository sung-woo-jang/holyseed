import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SiteMemoService } from './site-memo.service';
import { SiteStatus, SiteWorkType } from './entities';

const site = { id: 1, userId: 7, name: '계산동 ○○아파트', workType: SiteWorkType.ROOF, status: SiteStatus.ACTIVE };
const zones = [
  { id: 10, siteId: 1, name: '옥상 A', sortOrder: 0 },
  { id: 11, siteId: 1, name: '옥상 B', sortOrder: 1 },
];
// quantity = 미사용
const mats = [
  { id: 1, zoneId: 10, name: '우레탄 중도', unit: '통', quantity: 7, memo: null },
  { id: 2, zoneId: 11, name: '우레탄 중도', unit: '통', quantity: 2, memo: null },
  { id: 3, zoneId: 11, name: '보강포', unit: '롤', quantity: 0, memo: null },
  { id: 4, zoneId: 11, name: '신너', unit: '말', quantity: 0.5, memo: null },
];
// USE 기록 합계
const usedRows = [
  { material_id: 1, used: '3.00' },
  { material_id: 2, used: '1.00' },
  { material_id: 3, used: '3.00' },
];

function build(siteOverride: Partial<typeof site> = {}) {
  const siteRepo = { findOne: jest.fn().mockResolvedValue({ ...site, ...siteOverride }) };
  const zoneRepo = { find: jest.fn().mockResolvedValue(zones) };
  const matRepo = { find: jest.fn().mockResolvedValue(mats) };
  const ds = { query: jest.fn().mockResolvedValue(usedRows) };
  return new SiteMemoService(
    ds as never,
    siteRepo as never,
    zoneRepo as never,
    matRepo as never,
    {} as never,
    {} as never,
  );
}

describe('SiteMemoService', () => {
  it('요약: 자재+단위로 합산해 미사용·사용·총을 만든다', async () => {
    const r = await build().summary(1, 7);
    const mid = r.items.find((i) => i.name === '우레탄 중도')!;
    expect(mid).toMatchObject({ unused: 9, used: 4, total: 13 });
    expect(mid.zones.map((z) => [z.zoneName, z.unused, z.used, z.total])).toEqual([
      ['옥상 A', 7, 3, 10],
      ['옥상 B', 2, 1, 3],
    ]);
    expect(r.zoneTotals).toEqual([
      { zoneId: 10, name: '옥상 A', count: 1 },
      { zoneId: 11, name: '옥상 B', count: 3 },
    ]);
  });

  it('요약: 미사용 0이고 사용 기록이 있는 자재만 다 쓴 것으로 센다', async () => {
    const r = await build().summary(1, 7);
    expect(r.finished).toEqual([{ name: '보강포', unit: '롤', used: 3 }]);
  });

  it('요약 텍스트: 미사용/사용/총 줄, 다 쓴 것, 구역별 개수, 소수 수량', async () => {
    const { text } = await build().summary(1, 7);
    expect(text).toContain('[계산동 ○○아파트 · 옥상방수]');
    expect(text).toContain('■ 우레탄 중도  미사용 9통 / 사용 4통 / 총 13통');
    expect(text).toContain('■ 신너  미사용 0.5말 / 사용 0말 / 총 0.5말');
    expect(text).toContain('다 쓴 것 1개: 보강포 3롤');
    expect(text).toContain('구역별: 옥상 A 1개 · 옥상 B 3개');
    expect(text).not.toMatch(/불량|미개봉|잔량/);
  });

  it('다른 사용자의 현장은 접근할 수 없다', async () => {
    await expect(build().summary(1, 999)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('사용 기록 목록은 범위(materialId/zoneId/siteId)가 없으면 거부한다', async () => {
    await expect(build().listUsages({}, 7)).rejects.toBeInstanceOf(BadRequestException);
  });
});
