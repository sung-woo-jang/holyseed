import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  SiteMemoMaterial,
  SiteMemoPreset,
  SiteMemoSite,
  SiteMemoSlot,
  SiteMemoUsage,
  SiteMemoZone,
  SiteStatus,
  UsageKind,
} from './entities';
import {
  AdjustDto,
  CreateMaterialDto,
  CreatePresetDto,
  CreateSiteDto,
  CreateZoneDto,
  DistributeDto,
  UpdateMaterialDto,
  UpdatePresetDto,
  UpdateSiteDto,
  UpdateZoneDto,
  UsageDto,
  UsagesQueryDto,
  UseDto,
} from './dto';
import { DEFAULT_PRESETS, WORK_TYPE_LABEL } from './site-memo.constants';

/** 칸 하나 — zoneId null이면 현장 보관 */
export type SlotKey = number | null;

export interface SlotView {
  zoneId: number;
  zoneName: string;
  /** 그 구역에 남은 수량 */
  quantity: number;
  /** 그 구역에서 쓴 수량 */
  used: number;
}

/** 자재 + 수량 집계. 총 = 보관 + 구역 남음(assigned) + 사용 */
export type MaterialView = SiteMemoMaterial & {
  storageUsed: number;
  assigned: number;
  used: number;
  remaining: number;
  total: number;
  /** 현장의 모든 구역 순서대로 (안 나눈 구역은 0) */
  slots: SlotView[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 12.5 → "12.5", 3 → "3" */
function qtyText(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 한국 날짜 (YYYY-MM-DD) */
function kstDate(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
}

const slotLabel = (zoneId: SlotKey, zoneName: Map<number, string>) =>
  zoneId === null ? '현장 보관' : (zoneName.get(zoneId) ?? '삭제된 구역');

/**
 * 자재·구역·칸 행·USE 합계로 화면용 집계를 만든다 (DB 호출 없음 — 테스트 대상).
 * usedRows: (material_id, zone_id|null)별 USE 합
 */
export function buildMaterialViews(
  materials: SiteMemoMaterial[],
  zones: Pick<SiteMemoZone, 'id' | 'name'>[],
  slots: Pick<SiteMemoSlot, 'materialId' | 'zoneId' | 'quantity'>[],
  usedRows: { materialId: number; zoneId: SlotKey; used: number }[],
): MaterialView[] {
  return materials.map((m) => {
    const usedAt = (z: SlotKey) =>
      usedRows.filter((r) => r.materialId === m.id && r.zoneId === z).reduce((s, r) => s + r.used, 0);
    const slotViews = zones.map((z) => ({
      zoneId: z.id,
      zoneName: z.name,
      quantity: slots.find((s) => s.materialId === m.id && s.zoneId === z.id)?.quantity ?? 0,
      used: round2(usedAt(z.id)),
    }));
    const used = round2(usedRows.filter((r) => r.materialId === m.id).reduce((s, r) => s + r.used, 0));
    const assigned = round2(slotViews.reduce((s, v) => s + v.quantity, 0));
    const remaining = round2(m.storage + assigned);
    return {
      ...m,
      storageUsed: round2(usedAt(null)),
      assigned,
      used,
      remaining,
      total: round2(remaining + used),
      slots: slotViews,
    };
  });
}

/** 카톡용 요약문 */
export function summaryText(
  site: Pick<SiteMemoSite, 'name' | 'workType'>,
  views: MaterialView[],
  zones: Pick<SiteMemoZone, 'id' | 'name'>[],
  md: string,
): string {
  const lines: string[] = [`[${site.name} · ${WORK_TYPE_LABEL[site.workType]}] ${md} 기준`, ''];
  for (const v of views) {
    const parts = [
      ...(v.storage > 0 ? [`보관 ${qtyText(v.storage)}`] : []),
      ...v.slots.filter((s) => s.quantity > 0).map((s) => `${s.zoneName} ${qtyText(s.quantity)}`),
    ];
    lines.push(`■ ${v.name}${v.spec ? ` ${v.spec}` : ''} — 총 ${qtyText(v.total)}${v.unit}`);
    lines.push(
      `   남음 ${qtyText(v.remaining)}${parts.length ? ` (${parts.join(' · ')})` : ''} / 사용 ${qtyText(v.used)}`,
    );
  }
  if (views.length === 0) lines.push('(등록된 자재가 없습니다)');
  const zoneLines = zones
    .map((z) => {
      const items = views
        .map((v) => ({ v, s: v.slots.find((s) => s.zoneId === z.id) }))
        .filter((x) => x.s && x.s.quantity > 0)
        .map((x) => `${x.v.name} ${qtyText(x.s!.quantity)}${x.v.unit}`);
      return items.length ? `· ${z.name}: ${items.join(', ')}` : null;
    })
    .filter((l): l is string => l !== null);
  if (zoneLines.length) lines.push('', '구역별 남음', ...zoneLines);
  const finished = views.filter((v) => v.remaining <= 0 && v.used > 0);
  if (finished.length) {
    lines.push(
      '',
      `다 쓴 것 ${finished.length}개: ${finished.map((f) => `${f.name} ${qtyText(f.used)}${f.unit}`).join(', ')}`,
    );
  }
  return lines.join('\n');
}

@Injectable()
export class SiteMemoService implements OnModuleInit {
  private readonly logger = new Logger(SiteMemoService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(SiteMemoSite) private readonly siteRepo: Repository<SiteMemoSite>,
    @InjectRepository(SiteMemoZone) private readonly zoneRepo: Repository<SiteMemoZone>,
    @InjectRepository(SiteMemoMaterial) private readonly matRepo: Repository<SiteMemoMaterial>,
    @InjectRepository(SiteMemoPreset) private readonly presetRepo: Repository<SiteMemoPreset>,
    @InjectRepository(SiteMemoUsage) private readonly usageRepo: Repository<SiteMemoUsage>,
  ) {}

  /**
   * 2026-12-06 구조 변경(구역별 자재 → 현장 자재 + 구역 칸) 1회 정리.
   * 예전 테이블이 남아 있으면 그 시절 테스트 데이터(현장·구역 포함)를 지우고 예전 테이블을 없앤다.
   * 예전 테이블이 없으면 아무것도 안 한다. 여러 프로세스가 동시에 떠도 advisory lock으로 한 번만 돈다.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.ds.transaction(async (m) => {
        await m.query(`SELECT pg_advisory_xact_lock(hashtext('site_memo_legacy_cleanup'))`);
        const [row] = await m.query(`SELECT to_regclass('ad.site_memo_materials') IS NOT NULL AS legacy`);
        if (!row?.legacy) return;
        await m.query('DELETE FROM ad.site_memo_zones');
        await m.query('DELETE FROM ad.site_memo_sites');
        await m.query('DROP TABLE IF EXISTS ad.site_memo_usages');
        await m.query('DROP TABLE IF EXISTS ad.site_memo_materials');
        this.logger.log('현장 자재 메모: 예전 구조 테스트 데이터를 지우고 예전 테이블을 정리했습니다.');
      });
    } catch (e) {
      this.logger.warn(`현장 자재 메모 예전 테이블 정리 실패: ${e instanceof Error ? e.message : e}`);
    }
  }

  // ─── 소유 확인 ────────────────────────────────────────────────────────────────
  private async ownedSite(id: number, userId: number): Promise<SiteMemoSite> {
    const site = await this.siteRepo.findOne({ where: { id } });
    if (!site) throw new NotFoundException('현장을 찾을 수 없습니다.');
    if (site.userId !== userId) throw new ForbiddenException('접근 권한이 없습니다.');
    return site;
  }

  private async ownedZone(id: number, userId: number): Promise<{ zone: SiteMemoZone; site: SiteMemoSite }> {
    const zone = await this.zoneRepo.findOne({ where: { id } });
    if (!zone) throw new NotFoundException('구역을 찾을 수 없습니다.');
    const site = await this.ownedSite(zone.siteId, userId);
    return { zone, site };
  }

  private async ownedMaterial(id: number, userId: number): Promise<{ material: SiteMemoMaterial; site: SiteMemoSite }> {
    const material = await this.matRepo.findOne({ where: { id } });
    if (!material) throw new NotFoundException('자재를 찾을 수 없습니다.');
    const site = await this.ownedSite(material.siteId, userId);
    return { material, site };
  }

  private siteZones(siteId: number, m: EntityManager = this.ds.manager) {
    return m.find(SiteMemoZone, { where: { siteId }, order: { sortOrder: 'ASC', id: 'ASC' } });
  }

  /** 자재들의 칸·사용 합계를 모아 화면용으로 */
  private async views(materials: SiteMemoMaterial[], zones: SiteMemoZone[]): Promise<MaterialView[]> {
    if (materials.length === 0) return [];
    const ids = materials.map((m) => m.id);
    const slots = await this.ds.manager.find(SiteMemoSlot, { where: { materialId: In(ids) } });
    const rows: { material_id: number; zone_id: number | null; used: string }[] = await this.ds.query(
      `SELECT material_id, zone_id, COALESCE(SUM(amount), 0) AS used
         FROM ad.site_memo_logs
        WHERE kind = 'USE' AND material_id = ANY($1::int[])
        GROUP BY material_id, zone_id`,
      [ids],
    );
    return buildMaterialViews(
      materials,
      zones,
      slots,
      rows.map((r) => ({ materialId: r.material_id, zoneId: r.zone_id, used: parseFloat(r.used) })),
    );
  }

  private async siteViews(siteId: number) {
    const zones = await this.siteZones(siteId);
    const materials = await this.matRepo.find({ where: { siteId }, order: { createdAt: 'ASC', id: 'ASC' } });
    return { zones, views: await this.views(materials, zones) };
  }

  private async materialView(material: SiteMemoMaterial): Promise<MaterialView> {
    const [view] = await this.views([material], await this.siteZones(material.siteId));
    return view;
  }

  // ─── 현장 ─────────────────────────────────────────────────────────────────────
  async listSites(userId: number) {
    const sites = await this.siteRepo.find({ where: { userId }, order: { updatedAt: 'DESC' } });
    if (sites.length === 0) return [];
    const stats: { id: number; zone_count: number; material_count: number; last_at: Date }[] = await this.ds.query(
      `SELECT s.id,
              (SELECT COUNT(*) FROM ad.site_memo_zones z WHERE z.site_id = s.id)::int AS zone_count,
              (SELECT COUNT(*) FROM ad.site_memo_site_materials m WHERE m.site_id = s.id)::int AS material_count,
              GREATEST(s."updatedAt",
                       (SELECT MAX(m."updatedAt") FROM ad.site_memo_site_materials m WHERE m.site_id = s.id),
                       (SELECT MAX(l."createdAt") FROM ad.site_memo_logs l
                          JOIN ad.site_memo_site_materials m ON m.id = l.material_id WHERE m.site_id = s.id)) AS last_at
         FROM ad.site_memo_sites s
        WHERE s.user_id = $1`,
      [userId],
    );
    const byId = new Map(stats.map((s) => [s.id, s]));
    return sites
      .map((s) => {
        const st = byId.get(s.id);
        return {
          ...s,
          zoneCount: st?.zone_count ?? 0,
          materialCount: st?.material_count ?? 0,
          lastActivityAt: st?.last_at ?? s.updatedAt,
        };
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === SiteStatus.ACTIVE ? -1 : 1;
        return new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();
      });
  }

  async createSite(dto: CreateSiteDto, userId: number): Promise<SiteMemoSite> {
    const site = this.siteRepo.create({
      userId,
      name: dto.name,
      workType: dto.workType,
      address: dto.address || null,
      memo: dto.memo || null,
      status: SiteStatus.ACTIVE,
    });
    return this.siteRepo.save(site);
  }

  async updateSite(id: number, dto: UpdateSiteDto, userId: number): Promise<SiteMemoSite> {
    const site = await this.ownedSite(id, userId);
    if (dto.name !== undefined && dto.name !== '') site.name = dto.name;
    if (dto.workType !== undefined) site.workType = dto.workType;
    if (dto.address !== undefined) site.address = dto.address || null;
    if (dto.memo !== undefined) site.memo = dto.memo || null;
    if (dto.status !== undefined) site.status = dto.status;
    return this.siteRepo.save(site);
  }

  async deleteSite(id: number, userId: number): Promise<void> {
    await this.ownedSite(id, userId);
    await this.ds.transaction(async (m) => {
      const mats = await m.find(SiteMemoMaterial, { where: { siteId: id }, select: ['id'] });
      await this.deleteMaterialRows(
        m,
        mats.map((x) => x.id),
      );
      await m.delete(SiteMemoZone, { siteId: id });
      await m.delete(SiteMemoSite, { id });
    });
  }

  /**
   * 현장 상세 — 현장 자재(칸별 집계 포함)와 구역 목록(구역마다 남은 자재 요약).
   * 현장 보관도 칸 하나로 storageItems에 따로 준다.
   */
  async siteDetail(id: number, userId: number) {
    const site = await this.ownedSite(id, userId);
    const { zones, views } = await this.siteViews(id);
    return {
      site,
      materials: views,
      storageItems: views
        .filter((v) => v.storage > 0)
        .map((v) => ({ materialId: v.id, name: v.name, unit: v.unit, quantity: v.storage })),
      zones: zones.map((z) => {
        const items = views
          .map((v) => ({ v, s: v.slots.find((s) => s.zoneId === z.id)! }))
          .filter(({ s }) => s.quantity > 0 || s.used > 0)
          .map(({ v, s }) => ({ materialId: v.id, name: v.name, unit: v.unit, quantity: s.quantity, used: s.used }));
        return { ...z, items };
      }),
    };
  }

  // ─── 구역 ─────────────────────────────────────────────────────────────────────
  async createZone(dto: CreateZoneDto, userId: number): Promise<SiteMemoZone> {
    await this.ownedSite(dto.siteId, userId);
    const last = await this.zoneRepo.findOne({ where: { siteId: dto.siteId }, order: { sortOrder: 'DESC' } });
    return this.zoneRepo.save(
      this.zoneRepo.create({ siteId: dto.siteId, name: dto.name, sortOrder: (last?.sortOrder ?? -1) + 1, photos: [] }),
    );
  }

  async updateZone(id: number, dto: UpdateZoneDto, userId: number): Promise<SiteMemoZone> {
    const { zone } = await this.ownedZone(id, userId);
    if (dto.name !== undefined && dto.name !== '') zone.name = dto.name;
    if (dto.memo !== undefined) zone.memo = dto.memo || null;
    if (dto.photos !== undefined) zone.photos = dto.photos;
    return this.zoneRepo.save(zone);
  }

  /** 구역 삭제 — 그 구역에 남은 수량은 현장 보관으로 돌아간다. 사용 기록은 사용량으로 그대로 남는다 */
  async deleteZone(id: number, userId: number): Promise<void> {
    await this.ownedZone(id, userId);
    await this.ds.transaction(async (m) => {
      const slots = await m.find(SiteMemoSlot, { where: { zoneId: id } });
      for (const s of slots) {
        const mat = await m.findOne(SiteMemoMaterial, {
          where: { id: s.materialId },
          lock: { mode: 'pessimistic_write' },
        });
        if (mat && s.quantity > 0) {
          mat.storage = round2(mat.storage + s.quantity);
          await m.save(mat);
        }
      }
      await m.delete(SiteMemoSlot, { zoneId: id });
      await m.delete(SiteMemoZone, { id });
    });
  }

  async reorderZones(ids: number[], userId: number): Promise<void> {
    for (const id of ids) await this.ownedZone(id, userId);
    await this.ds.transaction(async (m) => {
      for (let i = 0; i < ids.length; i++) await m.update(SiteMemoZone, { id: ids[i] }, { sortOrder: i });
    });
  }

  /**
   * 구역 상세 — 이 구역에 나눈 자재(남음·사용·배정=남음+사용)와
   * 현장 보관에서 가져올 수 있는 자재(available), 같은 현장 구역 목록(siblings).
   */
  async zoneDetail(id: number, userId: number) {
    const { zone, site } = await this.ownedZone(id, userId);
    const { zones, views } = await this.siteViews(site.id);
    const items = views
      .map((v) => ({ v, s: v.slots.find((s) => s.zoneId === id)! }))
      .filter(({ s }) => s.quantity > 0 || s.used > 0)
      .map(({ v, s }) => ({ ...v, quantity: s.quantity, zoneUsed: s.used, allotted: round2(s.quantity + s.used) }));
    return {
      zone,
      site: { id: site.id, name: site.name, workType: site.workType },
      items,
      available: views.filter((v) => v.storage > 0),
      siblings: zones.map((z) => ({ id: z.id, name: z.name })),
    };
  }

  // ─── 자재 ─────────────────────────────────────────────────────────────────────
  /** 트랜잭션 안에서 자재와 칸·기록을 함께 지운다 */
  private async deleteMaterialRows(m: EntityManager, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await m.delete(SiteMemoUsage, { materialId: In(ids) });
    await m.delete(SiteMemoSlot, { materialId: In(ids) });
    await m.delete(SiteMemoMaterial, { id: In(ids) });
  }

  /** 현장 자재 등록 — 처음 수량은 전부 현장 보관으로 */
  async createMaterial(dto: CreateMaterialDto, userId: number): Promise<MaterialView> {
    await this.ownedSite(dto.siteId, userId);
    const quantity = round2(dto.quantity ?? 1);
    const material = await this.matRepo.save(
      this.matRepo.create({
        siteId: dto.siteId,
        name: dto.name,
        spec: dto.spec || null,
        initialQuantity: quantity,
        storage: quantity,
        unit: dto.unit || '개',
        memo: dto.memo || null,
        photos: dto.photos ?? [],
      }),
    );
    await this.rememberUnit(userId, material.name, material.unit);
    return this.materialView(material);
  }

  /** 자재 상세 — 칸별 집계 + 같은 현장 구역 목록 */
  async materialDetail(id: number, userId: number) {
    const { material, site } = await this.ownedMaterial(id, userId);
    const zones = await this.siteZones(site.id);
    const [view] = await this.views([material], zones);
    return {
      material: view,
      site: { id: site.id, name: site.name, workType: site.workType },
      zones: zones.map((z) => ({ id: z.id, name: z.name })),
    };
  }

  /** 이름·규격·단위·메모·사진 수정 (수량은 사용·입고·나누기·보정으로만) */
  async updateMaterial(id: number, dto: UpdateMaterialDto, userId: number): Promise<MaterialView> {
    const { material } = await this.ownedMaterial(id, userId);
    if (dto.name !== undefined && dto.name !== '') material.name = dto.name;
    if (dto.spec !== undefined) material.spec = dto.spec || null;
    if (dto.unit !== undefined && dto.unit !== '') material.unit = dto.unit;
    if (dto.memo !== undefined) material.memo = dto.memo || null;
    if (dto.photos !== undefined) material.photos = dto.photos;
    const saved = await this.matRepo.save(material);
    if (dto.unit !== undefined) await this.rememberUnit(userId, saved.name, saved.unit);
    return this.materialView(saved);
  }

  async deleteMaterial(id: number, userId: number): Promise<void> {
    await this.ownedMaterial(id, userId);
    await this.ds.transaction((m) => this.deleteMaterialRows(m, [id]));
  }

  /** 자재마다 마지막으로 쓴 단위를 추천 목록 기본 단위로 기억 */
  private async rememberUnit(userId: number, name: string, unit: string): Promise<void> {
    await this.presetRepo.update({ userId, name }, { defaultUnit: unit });
  }

  // ─── 칸 수량 변경 (항상 자재 행을 잠근 트랜잭션 안에서) ────────────────────────
  /** 칸이 같은 현장 구역인지 확인 (null = 현장 보관은 늘 허용) */
  private async assertZoneOfSite(m: EntityManager, zoneId: SlotKey, siteId: number): Promise<void> {
    if (zoneId === null) return;
    const zone = await m.findOne(SiteMemoZone, { where: { id: zoneId } });
    if (!zone || zone.siteId !== siteId) throw new BadRequestException('같은 현장의 구역이 아닙니다.');
  }

  private async lockMaterial(m: EntityManager, id: number): Promise<SiteMemoMaterial> {
    const material = await m.findOne(SiteMemoMaterial, { where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!material) throw new NotFoundException('자재를 찾을 수 없습니다.');
    return material;
  }

  private async slotQty(m: EntityManager, material: SiteMemoMaterial, zoneId: SlotKey): Promise<number> {
    if (zoneId === null) return material.storage;
    const slot = await m.findOne(SiteMemoSlot, { where: { materialId: material.id, zoneId } });
    return slot?.quantity ?? 0;
  }

  /** 칸 수량을 delta만큼 바꾼다. 음수가 되면 거부 */
  private async changeSlot(
    m: EntityManager,
    material: SiteMemoMaterial,
    zoneId: SlotKey,
    delta: number,
    shortMessage: (have: number) => string,
  ): Promise<void> {
    if (zoneId === null) {
      const next = round2(material.storage + delta);
      if (next < 0) throw new BadRequestException(shortMessage(material.storage));
      material.storage = next;
      await m.save(material);
      return;
    }
    let slot = await m.findOne(SiteMemoSlot, { where: { materialId: material.id, zoneId } });
    const have = slot?.quantity ?? 0;
    const next = round2(have + delta);
    if (next < 0) throw new BadRequestException(shortMessage(have));
    if (!slot) slot = m.create(SiteMemoSlot, { materialId: material.id, zoneId, quantity: 0 });
    slot.quantity = next;
    await m.save(slot);
  }

  private async zoneNames(siteId: number): Promise<Map<number, string>> {
    const zones = await this.siteZones(siteId);
    return new Map(zones.map((z) => [z.id, z.name]));
  }

  /** 사용 — 고른 칸(구역 또는 현장 보관)에서 차감 */
  async useMaterial(id: number, dto: UseDto, userId: number) {
    const { site } = await this.ownedMaterial(id, userId);
    const names = await this.zoneNames(site.id);
    const zoneId = dto.zoneId ?? null;
    const amount = round2(dto.amount);
    const result = await this.ds.transaction(async (m) => {
      await this.assertZoneOfSite(m, zoneId, site.id);
      const material = await this.lockMaterial(m, id);
      await this.changeSlot(
        m,
        material,
        zoneId,
        -amount,
        (have) => `${slotLabel(zoneId, names)} 남은 ${qtyText(have)}${material.unit}보다 많이 쓸 수 없습니다.`,
      );
      const usage = await m.save(
        m.create(SiteMemoUsage, {
          materialId: id,
          kind: UsageKind.USE,
          amount,
          zoneId,
          fromZoneId: null,
          memo: dto.memo || null,
          usedOn: dto.usedOn || kstDate(),
        }),
      );
      return { material, usage };
    });
    return { material: await this.materialView(result.material), usage: result.usage };
  }

  /** 입고 — 현장 보관으로 */
  async restockMaterial(id: number, dto: UsageDto, userId: number) {
    await this.ownedMaterial(id, userId);
    const amount = round2(dto.amount);
    const result = await this.ds.transaction(async (m) => {
      const material = await this.lockMaterial(m, id);
      material.storage = round2(material.storage + amount);
      await m.save(material);
      const usage = await m.save(
        m.create(SiteMemoUsage, {
          materialId: id,
          kind: UsageKind.RESTOCK,
          amount,
          zoneId: null,
          fromZoneId: null,
          memo: dto.memo || null,
          usedOn: dto.usedOn || kstDate(),
        }),
      );
      return { material, usage };
    });
    return { material: await this.materialView(result.material), usage: result.usage };
  }

  /** 나누기·옮기기 — 칸 사이 이동을 순서대로 적용 (총은 그대로). 하나라도 모자라면 전부 취소 */
  async distribute(id: number, dto: DistributeDto, userId: number) {
    const { site } = await this.ownedMaterial(id, userId);
    const names = await this.zoneNames(site.id);
    const moves = dto.moves
      .map((x) => ({ from: x.fromZoneId ?? null, to: x.toZoneId ?? null, amount: round2(x.amount) }))
      .filter((x) => x.amount > 0);
    if (moves.length === 0) throw new BadRequestException('옮길 수량이 없습니다.');
    if (moves.some((x) => x.from === x.to)) throw new BadRequestException('보내는 칸과 받는 칸이 같습니다.');
    const result = await this.ds.transaction(async (m) => {
      const material = await this.lockMaterial(m, id);
      const usages: SiteMemoUsage[] = [];
      for (const mv of moves) {
        await this.assertZoneOfSite(m, mv.from, site.id);
        await this.assertZoneOfSite(m, mv.to, site.id);
        await this.changeSlot(
          m,
          material,
          mv.from,
          -mv.amount,
          (have) => `${slotLabel(mv.from, names)} 남은 ${qtyText(have)}${material.unit}보다 많이 옮길 수 없습니다.`,
        );
        await this.changeSlot(m, material, mv.to, mv.amount, () => '');
        usages.push(
          await m.save(
            m.create(SiteMemoUsage, {
              materialId: id,
              kind: UsageKind.MOVE,
              amount: mv.amount,
              zoneId: mv.to,
              fromZoneId: mv.from,
              memo: dto.memo || null,
              usedOn: dto.usedOn || kstDate(),
            }),
          ),
        );
      }
      return { material, usages };
    });
    return { material: await this.materialView(result.material), usages: result.usages };
  }

  /** 칸 수량을 실제 남은 양에 맞춘다 — 차이만큼 보정(ADJUST) 기록 */
  async adjustMaterial(id: number, dto: AdjustDto, userId: number) {
    const { site } = await this.ownedMaterial(id, userId);
    const zoneId = dto.zoneId ?? null;
    const target = round2(dto.quantity);
    const result = await this.ds.transaction(async (m) => {
      await this.assertZoneOfSite(m, zoneId, site.id);
      const material = await this.lockMaterial(m, id);
      const delta = round2(target - (await this.slotQty(m, material, zoneId)));
      if (delta === 0) return { material, usage: null };
      await this.changeSlot(m, material, zoneId, delta, () => '');
      const usage = await m.save(
        m.create(SiteMemoUsage, {
          materialId: id,
          kind: UsageKind.ADJUST,
          amount: delta,
          zoneId,
          fromZoneId: null,
          memo: dto.memo || null,
          usedOn: dto.usedOn || kstDate(),
        }),
      );
      return { material, usage };
    });
    return { material: await this.materialView(result.material), usage: result.usage };
  }

  /** 기록 목록 (자재/구역/현장 중 하나로 범위 지정), 최신순. 구역 범위는 그 구역이 받거나 보낸 기록 모두 */
  async listUsages(dto: UsagesQueryDto, userId: number) {
    let where: string;
    let param: number;
    let siteId: number;
    if (dto.materialId !== undefined) {
      siteId = (await this.ownedMaterial(dto.materialId, userId)).site.id;
      where = 'u.material_id = $1';
      param = dto.materialId;
    } else if (dto.zoneId !== undefined) {
      siteId = (await this.ownedZone(dto.zoneId, userId)).site.id;
      where = '(u.zone_id = $1 OR u.from_zone_id = $1)';
      param = dto.zoneId;
    } else if (dto.siteId !== undefined) {
      siteId = (await this.ownedSite(dto.siteId, userId)).id;
      where = 'm.site_id = $1';
      param = dto.siteId;
    } else {
      throw new BadRequestException('materialId, zoneId, siteId 중 하나가 필요합니다.');
    }
    const names = await this.zoneNames(siteId);
    const rows: Record<string, any>[] = await this.ds.query(
      `SELECT u.id, u.material_id, u.kind, u.amount, u.zone_id, u.from_zone_id, u.memo,
              to_char(u.used_on, 'YYYY-MM-DD') AS used_on, u."createdAt" AS created_at,
              m.name AS material_name, m.unit
         FROM ad.site_memo_logs u
         JOIN ad.site_memo_site_materials m ON m.id = u.material_id
        WHERE ${where}
        ORDER BY u.used_on DESC, u.id DESC
        LIMIT ${dto.limit ?? 100}`,
      [param],
    );
    return rows.map((r) => {
      const zoneId = r.zone_id as number | null;
      const fromZoneId = r.from_zone_id as number | null;
      return {
        id: r.id as number,
        materialId: r.material_id as number,
        kind: r.kind as UsageKind,
        amount: parseFloat(r.amount),
        zoneId,
        zoneName: slotLabel(zoneId, names),
        fromZoneId,
        fromZoneName: r.kind === UsageKind.MOVE ? slotLabel(fromZoneId, names) : null,
        memo: r.memo as string | null,
        usedOn: r.used_on as string,
        createdAt: r.created_at as Date,
        materialName: r.material_name as string,
        unit: r.unit as string,
      };
    });
  }

  /** 기록 하나를 되돌린다 — 그 기록이 바꾼 칸 수량을 반대로 돌리고 기록을 지운다 */
  async undoUsage(usageId: number, userId: number) {
    const usage = await this.usageRepo.findOne({ where: { id: usageId } });
    if (!usage) throw new NotFoundException('기록을 찾을 수 없습니다.');
    const { site } = await this.ownedMaterial(usage.materialId, userId);
    const names = await this.zoneNames(site.id);
    const gone = (z: SlotKey) => z !== null && !names.has(z);
    const result = await this.ds.transaction(async (m) => {
      const material = await this.lockMaterial(m, usage.materialId);
      const fresh = await m.findOne(SiteMemoUsage, { where: { id: usageId } });
      if (!fresh) throw new NotFoundException('이미 되돌린 기록입니다.');
      if (gone(fresh.zoneId) || gone(fresh.fromZoneId)) {
        throw new BadRequestException('구역이 삭제돼 이 기록은 되돌릴 수 없습니다.');
      }
      const short = (z: SlotKey) => (have: number) =>
        `${slotLabel(z, names)}에 ${qtyText(have)}${material.unit}만 남아 있어 되돌릴 수 없습니다.`;
      switch (fresh.kind) {
        case UsageKind.USE:
          await this.changeSlot(m, material, fresh.zoneId, fresh.amount, () => '');
          break;
        case UsageKind.RESTOCK:
          await this.changeSlot(m, material, null, -fresh.amount, short(null));
          break;
        case UsageKind.ADJUST:
          await this.changeSlot(m, material, fresh.zoneId, -fresh.amount, short(fresh.zoneId));
          break;
        case UsageKind.MOVE:
          await this.changeSlot(m, material, fresh.zoneId, -fresh.amount, short(fresh.zoneId));
          await this.changeSlot(m, material, fresh.fromZoneId, fresh.amount, () => '');
          break;
      }
      await m.delete(SiteMemoUsage, { id: fresh.id });
      return material;
    });
    return { material: await this.materialView(result) };
  }

  // ─── 현장 요약 ────────────────────────────────────────────────────────────────
  async summary(id: number, userId: number) {
    const site = await this.ownedSite(id, userId);
    const { zones, views } = await this.siteViews(id);
    const today = kstDate();
    const finished = views
      .filter((v) => v.remaining <= 0 && v.used > 0)
      .map((v) => ({ name: v.name, unit: v.unit, used: v.used }));
    return {
      site,
      items: views,
      finished,
      zoneTotals: zones.map((z) => ({
        zoneId: z.id,
        name: z.name,
        items: views
          .map((v) => ({ v, s: v.slots.find((s) => s.zoneId === z.id)! }))
          .filter(({ s }) => s.quantity > 0)
          .map(({ v, s }) => ({ name: v.name, unit: v.unit, quantity: s.quantity })),
      })),
      text: summaryText(site, views, zones, `${today.slice(5, 7)}/${today.slice(8, 10)}`),
    };
  }

  // ─── 추천 자재 목록 ───────────────────────────────────────────────────────────
  private async seedPresets(userId: number): Promise<void> {
    const count = await this.presetRepo.count({ where: { userId } });
    if (count > 0) return;
    const order: Record<string, number> = {};
    await this.presetRepo.save(
      DEFAULT_PRESETS.map((p) => {
        order[p.workType] = (order[p.workType] ?? -1) + 1;
        return this.presetRepo.create({
          userId,
          workType: p.workType,
          name: p.name,
          defaultUnit: p.unit,
          sortOrder: order[p.workType]!,
          hidden: false,
        });
      }),
    );
  }

  async listPresets(userId: number): Promise<SiteMemoPreset[]> {
    await this.seedPresets(userId);
    return this.presetRepo.find({ where: { userId }, order: { workType: 'ASC', sortOrder: 'ASC', id: 'ASC' } });
  }

  async createPreset(dto: CreatePresetDto, userId: number): Promise<SiteMemoPreset> {
    await this.seedPresets(userId);
    const last = await this.presetRepo.findOne({
      where: { userId, workType: dto.workType },
      order: { sortOrder: 'DESC' },
    });
    return this.presetRepo.save(
      this.presetRepo.create({
        userId,
        workType: dto.workType,
        name: dto.name,
        defaultUnit: dto.defaultUnit || '개',
        sortOrder: (last?.sortOrder ?? -1) + 1,
        hidden: false,
      }),
    );
  }

  async updatePreset(id: number, dto: UpdatePresetDto, userId: number): Promise<SiteMemoPreset> {
    const preset = await this.presetRepo.findOne({ where: { id } });
    if (!preset) throw new NotFoundException('자재 항목을 찾을 수 없습니다.');
    if (preset.userId !== userId) throw new ForbiddenException('접근 권한이 없습니다.');
    if (dto.name !== undefined && dto.name !== '') preset.name = dto.name;
    if (dto.defaultUnit !== undefined && dto.defaultUnit !== '') preset.defaultUnit = dto.defaultUnit;
    if (dto.hidden !== undefined) preset.hidden = dto.hidden;
    return this.presetRepo.save(preset);
  }

  async deletePreset(id: number, userId: number): Promise<void> {
    const preset = await this.presetRepo.findOne({ where: { id } });
    if (!preset) throw new NotFoundException('자재 항목을 찾을 수 없습니다.');
    if (preset.userId !== userId) throw new ForbiddenException('접근 권한이 없습니다.');
    await this.presetRepo.delete({ id });
  }

  /** 추천 목록을 처음 기본값으로 되돌림 (이미 기록된 자재는 그대로) */
  async resetPresets(userId: number): Promise<SiteMemoPreset[]> {
    await this.presetRepo.delete({ userId });
    return this.listPresets(userId);
  }
}
