import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  MaterialStatus,
  SiteMemoMaterial,
  SiteMemoPreset,
  SiteMemoSite,
  SiteMemoZone,
  SiteStatus,
  SiteWorkType,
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
} from './dto';
import { DEFAULT_PRESETS, STATUS_LABEL, STATUS_ORDER, WORK_TYPE_LABEL } from './site-memo.constants';

type StatusCounts = Record<MaterialStatus, number>;

export interface SummaryItem {
  name: string;
  unit: string;
  total: number;
  byStatus: StatusCounts;
  zones: { zoneId: number; zoneName: string; byStatus: StatusCounts }[];
}

const emptyCounts = (): StatusCounts => ({
  [MaterialStatus.NEW]: 0,
  [MaterialStatus.IN_USE]: 0,
  [MaterialStatus.LEFTOVER]: 0,
  [MaterialStatus.DAMAGED]: 0,
});

/** 12.5 → "12.5", 3 → "3" */
function qtyText(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function kstToday(): { md: string } {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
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
      damaged_count: number;
      last_at: Date;
    }[] = await this.ds.query(
      `SELECT s.id,
              COUNT(DISTINCT z.id)::int AS zone_count,
              COUNT(m.id)::int AS material_count,
              (COUNT(m.id) FILTER (WHERE m.status = 'DAMAGED'))::int AS damaged_count,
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
          damagedCount: st?.damaged_count ?? 0,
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
      if (zoneIds.length > 0) await m.delete(SiteMemoMaterial, { zoneId: In(zoneIds) });
      await m.delete(SiteMemoZone, { siteId: id });
      await m.delete(SiteMemoSite, { id });
    });
  }

  /** 현장 + 구역 목록(구역별 상태 개수) */
  async siteDetail(id: number, userId: number) {
    const site = await this.ownedSite(id, userId);
    const zones = await this.zoneRepo.find({ where: { siteId: id }, order: { sortOrder: 'ASC', id: 'ASC' } });
    const rows: { zone_id: number; status: MaterialStatus; cnt: number }[] = await this.ds.query(
      `SELECT m.zone_id, m.status, COUNT(*)::int AS cnt
         FROM ad.site_memo_materials m
         JOIN ad.site_memo_zones z ON z.id = m.zone_id
        WHERE z.site_id = $1
        GROUP BY m.zone_id, m.status`,
      [id],
    );
    const counts = new Map<number, StatusCounts>();
    for (const r of rows) {
      const c = counts.get(r.zone_id) ?? emptyCounts();
      c[r.status] = r.cnt;
      counts.set(r.zone_id, c);
    }
    return {
      site,
      zones: zones.map((z) => {
        const c = counts.get(z.id) ?? emptyCounts();
        return { ...z, counts: c, materialCount: STATUS_ORDER.reduce((s, k) => s + c[k], 0) };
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
      await m.delete(SiteMemoMaterial, { zoneId: id });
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
    const materials = await this.matRepo.find({ where: { zoneId: id }, order: { createdAt: 'ASC', id: 'ASC' } });
    const siblings = await this.zoneRepo.find({
      where: { siteId: site.id },
      order: { sortOrder: 'ASC', id: 'ASC' },
      select: ['id', 'name'],
    });
    return { zone, site: { id: site.id, name: site.name, workType: site.workType }, materials, siblings };
  }

  // ─── 자재 ─────────────────────────────────────────────────────────────────────
  async createMaterial(dto: CreateMaterialDto, userId: number): Promise<SiteMemoMaterial> {
    await this.ownedZone(dto.zoneId, userId);
    const material = await this.matRepo.save(
      this.matRepo.create({
        zoneId: dto.zoneId,
        name: dto.name,
        spec: dto.spec || null,
        quantity: dto.quantity ?? 1,
        unit: dto.unit || '개',
        status: dto.status ?? MaterialStatus.NEW,
        memo: dto.memo || null,
        photos: dto.photos ?? [],
      }),
    );
    await this.rememberUnit(userId, material.name, material.unit);
    return material;
  }

  async updateMaterial(id: number, dto: UpdateMaterialDto, userId: number): Promise<SiteMemoMaterial> {
    const { material, zone } = await this.ownedMaterial(id, userId);
    if (dto.zoneId !== undefined && dto.zoneId !== material.zoneId) {
      const { zone: target } = await this.ownedZone(dto.zoneId, userId);
      if (target.siteId !== zone.siteId) throw new ForbiddenException('같은 현장 안에서만 옮길 수 있습니다.');
      material.zoneId = target.id;
    }
    if (dto.name !== undefined && dto.name !== '') material.name = dto.name;
    if (dto.spec !== undefined) material.spec = dto.spec || null;
    if (dto.quantity !== undefined) material.quantity = dto.quantity;
    if (dto.unit !== undefined && dto.unit !== '') material.unit = dto.unit;
    if (dto.status !== undefined) material.status = dto.status;
    if (dto.memo !== undefined) material.memo = dto.memo || null;
    if (dto.photos !== undefined) material.photos = dto.photos;
    const saved = await this.matRepo.save(material);
    if (dto.unit !== undefined) await this.rememberUnit(userId, saved.name, saved.unit);
    return saved;
  }

  async deleteMaterial(id: number, userId: number): Promise<void> {
    await this.ownedMaterial(id, userId);
    await this.matRepo.delete({ id });
  }

  /** 자재마다 마지막으로 쓴 단위를 추천 목록 기본 단위로 기억 */
  private async rememberUnit(userId: number, name: string, unit: string): Promise<void> {
    await this.presetRepo.update({ userId, name }, { defaultUnit: unit });
  }

  // ─── 현장 요약 ────────────────────────────────────────────────────────────────
  async summary(id: number, userId: number) {
    const site = await this.ownedSite(id, userId);
    const zones = await this.zoneRepo.find({ where: { siteId: id }, order: { sortOrder: 'ASC', id: 'ASC' } });
    const zoneIds = zones.map((z) => z.id);
    const materials = zoneIds.length
      ? await this.matRepo.find({ where: { zoneId: In(zoneIds) }, order: { createdAt: 'ASC', id: 'ASC' } })
      : [];
    const zoneName = new Map(zones.map((z) => [z.id, z.name]));

    const items = new Map<string, SummaryItem>();
    for (const m of materials) {
      const key = `${m.name}\u0000${m.unit}`;
      let item: SummaryItem | undefined = items.get(key);
      if (!item) {
        item = { name: m.name, unit: m.unit, total: 0, byStatus: { ...emptyCounts() }, zones: [] };
        items.set(key, item);
      }
      item.total += m.quantity;
      item.byStatus[m.status] += m.quantity;
      let z = item.zones.find((x) => x.zoneId === m.zoneId);
      if (!z) {
        z = { zoneId: m.zoneId, zoneName: zoneName.get(m.zoneId) ?? '', byStatus: { ...emptyCounts() } };
        item.zones.push(z);
      }
      z.byStatus[m.status] += m.quantity;
    }

    const damaged = materials
      .filter((m) => m.status === MaterialStatus.DAMAGED)
      .map((m) => ({
        name: m.name,
        quantity: m.quantity,
        unit: m.unit,
        zoneId: m.zoneId,
        zoneName: zoneName.get(m.zoneId) ?? '',
        memo: m.memo,
      }));
    const zoneTotals = zones.map((z) => ({
      zoneId: z.id,
      name: z.name,
      count: materials.filter((m) => m.zoneId === z.id).length,
    }));

    const itemList = [...items.values()];
    const lines: string[] = [];
    lines.push(`[${site.name} · ${WORK_TYPE_LABEL[site.workType]}] ${kstToday().md} 기준`);
    if (damaged.length > 0) {
      lines.push(`⚠ 불량·파손: ${damaged.map((d) => `${d.name} ${qtyText(d.quantity)}${d.unit} (${d.zoneName})`).join(', ')}`);
    }
    lines.push('');
    for (const it of itemList) {
      const parts = STATUS_ORDER.filter((s) => it.byStatus[s] > 0).map((s) => `${STATUS_LABEL[s]} ${qtyText(it.byStatus[s])}${it.unit}`);
      lines.push(`■ ${it.name}  ${parts.join(' / ')}`);
    }
    if (itemList.length === 0) lines.push('(등록된 자재가 없습니다)');
    lines.push('');
    lines.push(`구역별: ${zoneTotals.map((z) => `${z.name} ${z.count}개`).join(' · ') || '-'}`);

    return { site, items: itemList, damaged, zoneTotals, text: lines.join('\n') };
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
    const last = await this.presetRepo.findOne({ where: { userId, workType: dto.workType }, order: { sortOrder: 'DESC' } });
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
