import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  SiteMemoMaterial,
  SiteMemoPreset,
  SiteMemoSite,
  SiteMemoUsage,
  SiteMemoZone,
  SiteStatus,
  UsageKind,
} from './entities';
import {
  CreateMaterialDto,
  CreatePresetDto,
  CreateSiteDto,
  CreateZoneDto,
  UpdateMaterialDto,
  UpdatePresetDto,
  UpdateSiteDto,
  UpdateZoneDto,
  UsageDto,
  UsagesQueryDto,
} from './dto';
import { DEFAULT_PRESETS, WORK_TYPE_LABEL } from './site-memo.constants';

/** 미사용 / 사용 / 총(=미사용+사용) */
export interface Counts {
  unused: number;
  used: number;
  total: number;
}

export interface SummaryItem extends Counts {
  name: string;
  unit: string;
  zones: ({ zoneId: number; zoneName: string } & Counts)[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 12.5 → "12.5", 3 → "3" */
function qtyText(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 한국 날짜 (YYYY-MM-DD) */
function kstDate(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
}

function kstToday(): { md: string } {
  const f = kstDate();
  return { md: `${f.slice(5, 7)}/${f.slice(8, 10)}` };
}

@Injectable()
export class SiteMemoService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(SiteMemoSite) private readonly siteRepo: Repository<SiteMemoSite>,
    @InjectRepository(SiteMemoZone) private readonly zoneRepo: Repository<SiteMemoZone>,
    @InjectRepository(SiteMemoMaterial) private readonly matRepo: Repository<SiteMemoMaterial>,
    @InjectRepository(SiteMemoPreset) private readonly presetRepo: Repository<SiteMemoPreset>,
    @InjectRepository(SiteMemoUsage) private readonly usageRepo: Repository<SiteMemoUsage>,
  ) {}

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

  private async ownedMaterial(id: number, userId: number): Promise<{ material: SiteMemoMaterial; zone: SiteMemoZone }> {
    const material = await this.matRepo.findOne({ where: { id } });
    if (!material) throw new NotFoundException('자재를 찾을 수 없습니다.');
    const { zone } = await this.ownedZone(material.zoneId, userId);
    return { material, zone };
  }

  // ─── 현장 ─────────────────────────────────────────────────────────────────────
  async listSites(userId: number) {
    const sites = await this.siteRepo.find({ where: { userId }, order: { updatedAt: 'DESC' } });
    if (sites.length === 0) return [];
    const stats: {
      id: number;
      zone_count: number;
      material_count: number;
      last_at: Date;
    }[] = await this.ds.query(
      `SELECT s.id,
              COUNT(DISTINCT z.id)::int AS zone_count,
              COUNT(m.id)::int AS material_count,
              GREATEST(s."updatedAt", MAX(z."updatedAt"), MAX(m."updatedAt")) AS last_at
         FROM ad.site_memo_sites s
         LEFT JOIN ad.site_memo_zones z ON z.site_id = s.id
         LEFT JOIN ad.site_memo_materials m ON m.zone_id = z.id
        WHERE s.user_id = $1
        GROUP BY s.id`,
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
      const zones = await m.find(SiteMemoZone, { where: { siteId: id }, select: ['id'] });
      const zoneIds = zones.map((z) => z.id);
      if (zoneIds.length > 0) await this.deleteMaterialsOfZones(m, zoneIds);
      await m.delete(SiteMemoZone, { siteId: id });
      await m.delete(SiteMemoSite, { id });
    });
  }

  /** 현장 + 구역 목록(구역별 자재 줄 수 · 다 쓴 줄 수) */
  async siteDetail(id: number, userId: number) {
    const site = await this.ownedSite(id, userId);
    const zones = await this.zoneRepo.find({ where: { siteId: id }, order: { sortOrder: 'ASC', id: 'ASC' } });
    const rows: { zone_id: number; material_count: number; empty_count: number }[] = await this.ds.query(
      `SELECT m.zone_id,
              COUNT(*)::int AS material_count,
              (COUNT(*) FILTER (WHERE m.quantity <= 0))::int AS empty_count
         FROM ad.site_memo_materials m
         JOIN ad.site_memo_zones z ON z.id = m.zone_id
        WHERE z.site_id = $1
        GROUP BY m.zone_id`,
      [id],
    );
    const byZone = new Map(rows.map((r) => [r.zone_id, r]));
    return {
      site,
      zones: zones.map((z) => {
        const r = byZone.get(z.id);
        return { ...z, materialCount: r?.material_count ?? 0, emptyCount: r?.empty_count ?? 0 };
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

  async deleteZone(id: number, userId: number): Promise<void> {
    await this.ownedZone(id, userId);
    await this.ds.transaction(async (m) => {
      await this.deleteMaterialsOfZones(m, [id]);
      await m.delete(SiteMemoZone, { id });
    });
  }

  async reorderZones(ids: number[], userId: number): Promise<void> {
    for (const id of ids) await this.ownedZone(id, userId);
    await this.ds.transaction(async (m) => {
      for (let i = 0; i < ids.length; i++) await m.update(SiteMemoZone, { id: ids[i] }, { sortOrder: i });
    });
  }

  /** 구역 + 자재 목록 + 같은 현장의 다른 구역(옮기기용) */
  async zoneDetail(id: number, userId: number) {
    const { zone, site } = await this.ownedZone(id, userId);
    const rawMaterials = await this.matRepo.find({ where: { zoneId: id }, order: { createdAt: 'ASC', id: 'ASC' } });
    const used = await this.usedTotals(rawMaterials.map((m) => m.id));
    const materials = rawMaterials.map((m) => this.withCounts(m, used));
    const siblings = await this.zoneRepo.find({
      where: { siteId: site.id },
      order: { sortOrder: 'ASC', id: 'ASC' },
      select: ['id', 'name'],
    });
    return { zone, site: { id: site.id, name: site.name, workType: site.workType }, materials, siblings };
  }

  // ─── 자재 ─────────────────────────────────────────────────────────────────────
  /** 자재 id별 사용 합계 (USE 기록의 합) */
  private async usedTotals(materialIds: number[]): Promise<Map<number, number>> {
    if (materialIds.length === 0) return new Map();
    const rows: { material_id: number; used: string }[] = await this.ds.query(
      `SELECT material_id, COALESCE(SUM(amount), 0) AS used
         FROM ad.site_memo_usages
        WHERE kind = 'USE' AND material_id = ANY($1::int[])
        GROUP BY material_id`,
      [materialIds],
    );
    return new Map(rows.map((r) => [r.material_id, parseFloat(r.used)]));
  }

  /** 자재에 미사용/사용/총 수치를 붙여 돌려준다 */
  private withCounts(m: SiteMemoMaterial, used: Map<number, number>) {
    const u = used.get(m.id) ?? 0;
    return { ...m, unused: m.quantity, used: u, total: round2(m.quantity + u) };
  }

  /** 트랜잭션 안에서 구역들의 자재와 그 사용 기록을 함께 지운다 */
  private async deleteMaterialsOfZones(m: EntityManager, zoneIds: number[]): Promise<void> {
    const mats = await m.find(SiteMemoMaterial, { where: { zoneId: In(zoneIds) }, select: ['id'] });
    const ids = mats.map((x) => x.id);
    if (ids.length > 0) await m.delete(SiteMemoUsage, { materialId: In(ids) });
    await m.delete(SiteMemoMaterial, { zoneId: In(zoneIds) });
  }

  async createMaterial(dto: CreateMaterialDto, userId: number) {
    await this.ownedZone(dto.zoneId, userId);
    const quantity = dto.quantity ?? 1;
    const material = await this.matRepo.save(
      this.matRepo.create({
        zoneId: dto.zoneId,
        name: dto.name,
        spec: dto.spec || null,
        initialQuantity: quantity,
        quantity,
        unit: dto.unit || '개',
        memo: dto.memo || null,
        photos: dto.photos ?? [],
      }),
    );
    await this.rememberUnit(userId, material.name, material.unit);
    return this.withCounts(material, new Map());
  }

  async updateMaterial(id: number, dto: UpdateMaterialDto, userId: number) {
    const { material, zone } = await this.ownedMaterial(id, userId);
    if (dto.zoneId !== undefined && dto.zoneId !== material.zoneId) {
      const { zone: target } = await this.ownedZone(dto.zoneId, userId);
      if (target.siteId !== zone.siteId) throw new ForbiddenException('같은 현장 안에서만 옮길 수 있습니다.');
      material.zoneId = target.id;
    }
    if (dto.name !== undefined && dto.name !== '') material.name = dto.name;
    if (dto.spec !== undefined) material.spec = dto.spec || null;
    if (dto.unit !== undefined && dto.unit !== '') material.unit = dto.unit;
    if (dto.memo !== undefined) material.memo = dto.memo || null;
    if (dto.photos !== undefined) material.photos = dto.photos;
    // 수량을 직접 고치면 증감만큼 ADJUST 기록을 남긴다 (사용·입고는 use/restock 사용)
    const newQty = dto.quantity !== undefined ? round2(dto.quantity) : undefined;
    const saved = await this.ds.transaction(async (m) => {
      if (newQty !== undefined) {
        const locked = await m.findOne(SiteMemoMaterial, { where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!locked) throw new NotFoundException('자재를 찾을 수 없습니다.');
        const delta = round2(newQty - locked.quantity);
        if (delta !== 0) {
          material.quantity = newQty;
          await m.save(
            m.create(SiteMemoUsage, {
              materialId: id,
              kind: UsageKind.ADJUST,
              amount: delta,
              afterQuantity: newQty,
              memo: null,
              usedOn: kstDate(),
            }),
          );
        } else {
          material.quantity = locked.quantity;
        }
      }
      return m.save(material);
    });
    if (dto.unit !== undefined) await this.rememberUnit(userId, saved.name, saved.unit);
    return this.withCounts(saved, await this.usedTotals([saved.id]));
  }

  async deleteMaterial(id: number, userId: number): Promise<void> {
    await this.ownedMaterial(id, userId);
    await this.ds.transaction(async (m) => {
      await m.delete(SiteMemoUsage, { materialId: id });
      await m.delete(SiteMemoMaterial, { id });
    });
  }

  /** 자재마다 마지막으로 쓴 단위를 추천 목록 기본 단위로 기억 */
  private async rememberUnit(userId: number, name: string, unit: string): Promise<void> {
    await this.presetRepo.update({ userId, name }, { defaultUnit: unit });
  }

  // ─── 사용·입고 ────────────────────────────────────────────────────────────────
  /** 사용(USE)은 미사용에서 빼고, 입고(RESTOCK)는 더한다. 한 트랜잭션에서 행을 잠가 동시 입력을 막는다 */
  private async recordUsage(id: number, kind: UsageKind.USE | UsageKind.RESTOCK, dto: UsageDto, userId: number) {
    await this.ownedMaterial(id, userId);
    const amount = round2(dto.amount);
    const result = await this.ds.transaction(async (m) => {
      const material = await m.findOne(SiteMemoMaterial, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!material) throw new NotFoundException('자재를 찾을 수 없습니다.');
      const next = round2(kind === UsageKind.USE ? material.quantity - amount : material.quantity + amount);
      if (next < 0) {
        throw new BadRequestException(`미사용(${qtyText(material.quantity)}${material.unit})보다 많이 쓸 수 없습니다.`);
      }
      material.quantity = next;
      await m.save(material);
      const usage = await m.save(
        m.create(SiteMemoUsage, {
          materialId: id,
          kind,
          amount,
          afterQuantity: next,
          memo: dto.memo || null,
          usedOn: dto.usedOn || kstDate(),
        }),
      );
      return { material, usage };
    });
    const used = await this.usedTotals([id]);
    return { material: this.withCounts(result.material, used), usage: result.usage };
  }

  useMaterial(id: number, dto: UsageDto, userId: number) {
    return this.recordUsage(id, UsageKind.USE, dto, userId);
  }

  restockMaterial(id: number, dto: UsageDto, userId: number) {
    return this.recordUsage(id, UsageKind.RESTOCK, dto, userId);
  }

  /** 사용·입고 기록 목록 (자재/구역/현장 중 하나로 범위 지정), 최신순 */
  async listUsages(dto: UsagesQueryDto, userId: number) {
    let where: string;
    let param: number;
    if (dto.materialId !== undefined) {
      await this.ownedMaterial(dto.materialId, userId);
      where = 'u.material_id = $1';
      param = dto.materialId;
    } else if (dto.zoneId !== undefined) {
      await this.ownedZone(dto.zoneId, userId);
      where = 'm.zone_id = $1';
      param = dto.zoneId;
    } else if (dto.siteId !== undefined) {
      await this.ownedSite(dto.siteId, userId);
      where = 'z.site_id = $1';
      param = dto.siteId;
    } else {
      throw new BadRequestException('materialId, zoneId, siteId 중 하나가 필요합니다.');
    }
    const rows: Record<string, any>[] = await this.ds.query(
      `SELECT u.id, u.material_id, u.kind, u.amount, u.after_quantity, u.memo,
              to_char(u.used_on, 'YYYY-MM-DD') AS used_on, u."createdAt" AS created_at,
              m.name AS material_name, m.unit, m.zone_id, z.name AS zone_name
         FROM ad.site_memo_usages u
         JOIN ad.site_memo_materials m ON m.id = u.material_id
         JOIN ad.site_memo_zones z ON z.id = m.zone_id
        WHERE ${where}
        ORDER BY u.used_on DESC, u.id DESC
        LIMIT ${dto.limit ?? 100}`,
      [param],
    );
    return rows.map((r) => ({
      id: r.id,
      materialId: r.material_id,
      kind: r.kind as UsageKind,
      amount: parseFloat(r.amount),
      afterQuantity: parseFloat(r.after_quantity),
      memo: r.memo as string | null,
      usedOn: r.used_on as string,
      createdAt: r.created_at as Date,
      materialName: r.material_name as string,
      unit: r.unit as string,
      zoneId: r.zone_id as number,
      zoneName: r.zone_name as string,
    }));
  }

  /** 기록 하나를 되돌린다: 수량을 원상복구하고 같은 자재의 이후 기록 잔량도 같은 만큼 보정 */
  async undoUsage(usageId: number, userId: number) {
    const usage = await this.usageRepo.findOne({ where: { id: usageId } });
    if (!usage) throw new NotFoundException('기록을 찾을 수 없습니다.');
    await this.ownedMaterial(usage.materialId, userId);
    const result = await this.ds.transaction(async (m) => {
      const material = await m.findOne(SiteMemoMaterial, {
        where: { id: usage.materialId },
        lock: { mode: 'pessimistic_write' },
      });
      const fresh = await m.findOne(SiteMemoUsage, { where: { id: usageId } });
      if (!material || !fresh) throw new NotFoundException('이미 되돌린 기록입니다.');
      // 수량에 미친 영향: USE는 −amount, RESTOCK·ADJUST는 +amount → 되돌리면 반대로
      const effect = fresh.kind === UsageKind.USE ? -fresh.amount : fresh.amount;
      const next = round2(material.quantity - effect);
      if (next < 0) throw new BadRequestException('이미 사용한 수량이 있어 이 입고 기록은 되돌릴 수 없습니다.');
      material.quantity = next;
      await m.save(material);
      await m.query(
        `UPDATE ad.site_memo_usages SET after_quantity = after_quantity - $1
          WHERE material_id = $2 AND (used_on > $3 OR (used_on = $3 AND id > $4))`,
        [effect, material.id, fresh.usedOn, fresh.id],
      );
      await m.delete(SiteMemoUsage, { id: fresh.id });
      return material;
    });
    return { material: this.withCounts(result, await this.usedTotals([result.id])) };
  }

  // ─── 현장 요약 ────────────────────────────────────────────────────────────────
  async summary(id: number, userId: number) {
    const site = await this.ownedSite(id, userId);
    const zones = await this.zoneRepo.find({ where: { siteId: id }, order: { sortOrder: 'ASC', id: 'ASC' } });
    const zoneIds = zones.map((z) => z.id);
    const materials = zoneIds.length
      ? await this.matRepo.find({ where: { zoneId: In(zoneIds) }, order: { createdAt: 'ASC', id: 'ASC' } })
      : [];
    const used = await this.usedTotals(materials.map((m) => m.id));
    const zoneName = new Map(zones.map((z) => [z.id, z.name]));

    const items = new Map<string, SummaryItem>();
    for (const m of materials) {
      const key = `${m.name}\u0000${m.unit}`;
      let item: SummaryItem | undefined = items.get(key);
      if (!item) {
        item = { name: m.name, unit: m.unit, unused: 0, used: 0, total: 0, zones: [] };
        items.set(key, item);
      }
      const u = used.get(m.id) ?? 0;
      item.unused = round2(item.unused + m.quantity);
      item.used = round2(item.used + u);
      item.total = round2(item.unused + item.used);
      let z = item.zones.find((x) => x.zoneId === m.zoneId);
      if (!z) {
        z = { zoneId: m.zoneId, zoneName: zoneName.get(m.zoneId) ?? '', unused: 0, used: 0, total: 0 };
        item.zones.push(z);
      }
      z.unused = round2(z.unused + m.quantity);
      z.used = round2(z.used + u);
      z.total = round2(z.unused + z.used);
    }

    const zoneTotals = zones.map((z) => ({
      zoneId: z.id,
      name: z.name,
      count: materials.filter((m) => m.zoneId === z.id).length,
    }));

    const itemList = [...items.values()];
    /** 다 쓴 자재: 미사용이 0이고 사용 기록이 있는 것 */
    const finished = itemList
      .filter((it) => it.unused <= 0 && it.used > 0)
      .map((it) => ({ name: it.name, unit: it.unit, used: it.used }));

    const lines: string[] = [];
    lines.push(`[${site.name} · ${WORK_TYPE_LABEL[site.workType]}] ${kstToday().md} 기준`);
    lines.push('');
    for (const it of itemList) {
      lines.push(
        `■ ${it.name}  미사용 ${qtyText(it.unused)}${it.unit} / 사용 ${qtyText(it.used)}${it.unit} / 총 ${qtyText(it.total)}${it.unit}`,
      );
    }
    if (itemList.length === 0) lines.push('(등록된 자재가 없습니다)');
    lines.push('');
    if (finished.length > 0) {
      lines.push(
        `다 쓴 것 ${finished.length}개: ${finished.map((f) => `${f.name} ${qtyText(f.used)}${f.unit}`).join(', ')}`,
      );
    }
    lines.push(`구역별: ${zoneTotals.map((z) => `${z.name} ${z.count}개`).join(' · ') || '-'}`);

    return { site, items: itemList, finished, zoneTotals, text: lines.join('\n') };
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
