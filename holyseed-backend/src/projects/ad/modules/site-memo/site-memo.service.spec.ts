import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SiteMemoService, buildMaterialViews, summaryText } from './site-memo.service';
import { SiteMemoMaterial, SiteStatus, SiteWorkType } from './entities';

const site = { id: 1, userId: 7, name: '○○아파트 옥상', workType: SiteWorkType.ROOF, status: SiteStatus.ACTIVE };
const zones = [
  { id: 10, name: 'A구역' },
  { id: 11, name: 'B구역' },
  { id: 12, name: 'C구역' },
];
const mat = (id: number, name: string, unit: string, storage: number, spec: string | null = null) =>
  ({
    id,
    siteId: 1,
    name,
    spec,
    unit,
    storage,
    initialQuantity: 0,
    memo: null,
    photos: [],
  }) as unknown as SiteMemoMaterial;

// 우레탄: 40 입고 → A 16·B 12 나눔 → A 4·B 2·보관 2 사용 ⇒ 보관 10, A 12, B 10, 사용 8
const materials = [mat(1, '우레탄 방수제', '말', 10, '18kg'), mat(2, '부직포', '롤', 6), mat(3, '신너', '말', 0)];
const slots = [
  { materialId: 1, zoneId: 10, quantity: 12 },
  { materialId: 1, zoneId: 11, quantity: 10 },
];
const usedRows = [
  { materialId: 1, zoneId: 10, used: 4 },
  { materialId: 1, zoneId: 11, used: 2 },
  { materialId: 1, zoneId: null, used: 2 },
  { materialId: 3, zoneId: null, used: 3 },
];

describe('현장 자재 집계 (buildMaterialViews)', () => {
  const views = buildMaterialViews(materials, zones, slots, usedRows);

  it('총 = 보관 + 구역 남음 + 사용, 칸별 남음·사용', () => {
    const v = views[0];
    expect(v).toMatchObject({ storage: 10, storageUsed: 2, assigned: 22, used: 8, remaining: 32, total: 40 });
    expect(v.slots.map((s) => [s.zoneName, s.quantity, s.used])).toEqual([
      ['A구역', 12, 4],
      ['B구역', 10, 2],
      ['C구역', 0, 0],
    ]);
  });

  it('안 나눈 자재는 전부 현장 보관', () => {
    expect(views[1]).toMatchObject({ storage: 6, assigned: 0, used: 0, remaining: 6, total: 6 });
  });

  it('요약문: 자재별 총·남음 분포·사용, 구역별 남음, 다 쓴 것', () => {
    const text = summaryText(site, views, zones, '12/06');
    expect(text).toContain('[○○아파트 옥상 · 옥상방수] 12/06 기준');
    expect(text).toContain('■ 우레탄 방수제 18kg — 총 40말');
    expect(text).toContain('   남음 32 (보관 10 · A구역 12 · B구역 10) / 사용 8');
    expect(text).toContain('   남음 6 (보관 6) / 사용 0');
    expect(text).toContain('· A구역: 우레탄 방수제 12말');
    expect(text).not.toContain('· C구역');
    expect(text).toContain('다 쓴 것 1개: 신너 3말');
  });
});

describe('SiteMemoService', () => {
  function build() {
    const siteRepo = { findOne: jest.fn().mockResolvedValue(site) };
    return new SiteMemoService(
      { query: jest.fn(), manager: {} } as never,
      siteRepo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('다른 사용자의 현장은 접근할 수 없다', async () => {
    await expect(build().summary(1, 999)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('기록 목록은 범위(materialId/zoneId/siteId)가 없으면 거부한다', async () => {
    await expect(build().listUsages({}, 7)).rejects.toBeInstanceOf(BadRequestException);
  });
});
