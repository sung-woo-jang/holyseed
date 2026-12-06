import { api } from '../lib/api';

export type SiteWorkType = 'ROOF' | 'PARKING' | 'ETC';
export type SiteStatus = 'ACTIVE' | 'DONE';
export type UsageKind = 'USE' | 'RESTOCK' | 'ADJUST' | 'MOVE';

export interface SitePhoto {
  filename: string;
  path: string;
  url: string;
}

export interface Site {
  id: number;
  name: string;
  workType: SiteWorkType;
  address: string | null;
  memo: string | null;
  status: SiteStatus;
  updatedAt: string;
}

export interface SiteListItem extends Site {
  zoneCount: number;
  materialCount: number;
  lastActivityAt: string;
}

export interface Zone {
  id: number;
  siteId: number;
  name: string;
  memo: string | null;
  photos: SitePhoto[];
  sortOrder: number;
}

/** 구역 탭 카드 — 그 구역에 나눈 자재 요약 */
export interface ZoneListItem extends Zone {
  items: { materialId: number; name: string; unit: string; quantity: number; used: number }[];
}

/** 자재를 구역에 나눈 칸 (현장의 모든 구역 순서대로, 안 나눈 구역은 0) */
export interface MaterialSlot {
  zoneId: number;
  zoneName: string;
  /** 그 구역에 남은 수량 */
  quantity: number;
  /** 그 구역에서 쓴 수량 */
  used: number;
}

/** 현장 단위 자재 + 칸별 집계. 총 = 현장 보관 + 구역 남음(assigned) + 사용 */
export interface Material {
  id: number;
  siteId: number;
  name: string;
  spec: string | null;
  unit: string;
  memo: string | null;
  photos: SitePhoto[];
  updatedAt: string;
  initialQuantity: number;
  /** 현장 보관(구역 미배정) 남은 수량 */
  storage: number;
  /** 현장 보관에서 쓴 수량 */
  storageUsed: number;
  /** 구역에 나눠 남은 수량 합 */
  assigned: number;
  used: number;
  /** 남음 = 보관 + 구역 */
  remaining: number;
  total: number;
  slots: MaterialSlot[];
}

/** 구역 화면 줄 — 이 구역 칸 수치가 붙는다 */
export interface ZoneMaterial extends Material {
  /** 이 구역 남음 */
  quantity: number;
  /** 이 구역에서 쓴 양 */
  zoneUsed: number;
  /** 배정 = 남음 + 사용 */
  allotted: number;
}

export interface SiteDetail {
  site: Site;
  materials: Material[];
  storageItems: { materialId: number; name: string; unit: string; quantity: number }[];
  zones: ZoneListItem[];
}

export interface ZoneDetail {
  zone: Zone;
  site: { id: number; name: string; workType: SiteWorkType };
  items: ZoneMaterial[];
  /** 현장 보관에서 가져올 수 있는 자재 */
  available: Material[];
  siblings: { id: number; name: string }[];
}

export interface MaterialDetail {
  material: Material;
  site: { id: number; name: string; workType: SiteWorkType };
  zones: { id: number; name: string }[];
}

export interface Usage {
  id: number;
  materialId: number;
  kind: UsageKind;
  /** USE·RESTOCK·MOVE는 양수, ADJUST는 부호 있는 증감 */
  amount: number;
  /** USE·ADJUST: 대상 칸, MOVE: 받은 칸 (null = 현장 보관) */
  zoneId: number | null;
  zoneName: string;
  fromZoneId: number | null;
  fromZoneName: string | null;
  memo: string | null;
  usedOn: string;
  createdAt: string;
  materialName: string;
  unit: string;
}

export interface UsageInput {
  amount: number;
  memo?: string;
  usedOn?: string;
}

export interface MoveInput {
  fromZoneId?: number | null;
  toZoneId?: number | null;
  amount: number;
}

export interface Preset {
  id: number;
  workType: SiteWorkType;
  name: string;
  defaultUnit: string;
  sortOrder: number;
  hidden: boolean;
}

export interface SiteSummary {
  site: Site;
  items: Material[];
  /** 다 쓴 것: 남음 0이고 사용 기록이 있는 자재 */
  finished: { name: string; unit: string; used: number }[];
  zoneTotals: { zoneId: number; name: string; items: { name: string; unit: string; quantity: number }[] }[];
  text: string;
}

export interface MaterialInput {
  siteId: number;
  name: string;
  spec?: string;
  /** 처음 들어온 수량 — 현장 보관으로 */
  quantity?: number;
  unit?: string;
  memo?: string;
  photos?: SitePhoto[];
}

export const siteMemoApi = {
  sites: () => api.get<SiteListItem[]>('/site-memo/sites').then((r) => r.data),
  createSite: (dto: { name: string; workType: SiteWorkType; address?: string; memo?: string }) =>
    api.post<Site>('/site-memo/sites/create', dto).then((r) => r.data),
  site: (id: number) => api.post<SiteDetail>('/site-memo/sites/detail', { id }).then((r) => r.data),
  summary: (id: number) => api.post<SiteSummary>('/site-memo/sites/summary', { id }).then((r) => r.data),
  updateSite: (id: number, dto: Partial<{ name: string; workType: SiteWorkType; address: string | null; memo: string | null; status: SiteStatus }>) =>
    api.post<Site>(`/site-memo/sites/${id}/update`, dto).then((r) => r.data),
  deleteSite: (id: number) => api.post(`/site-memo/sites/${id}/delete`).then((r) => r.data),

  createZone: (siteId: number, name: string) => api.post<Zone>('/site-memo/zones/create', { siteId, name }).then((r) => r.data),
  zone: (id: number) => api.post<ZoneDetail>('/site-memo/zones/detail', { id }).then((r) => r.data),
  updateZone: (id: number, dto: Partial<{ name: string; memo: string | null; photos: SitePhoto[] }>) =>
    api.post<Zone>(`/site-memo/zones/${id}/update`, dto).then((r) => r.data),
  deleteZone: (id: number) => api.post(`/site-memo/zones/${id}/delete`).then((r) => r.data),

  createMaterial: (dto: MaterialInput) => api.post<Material>('/site-memo/materials/create', dto).then((r) => r.data),
  material: (id: number) => api.post<MaterialDetail>('/site-memo/materials/detail', { id }).then((r) => r.data),
  updateMaterial: (
    id: number,
    dto: Partial<{ name: string; unit: string; photos: SitePhoto[] }> & { spec?: string | null; memo?: string | null },
  ) => api.post<Material>(`/site-memo/materials/${id}/update`, dto).then((r) => r.data),
  /** zoneId 없거나 null이면 현장 보관에서 차감 */
  useMaterial: (id: number, dto: UsageInput & { zoneId?: number | null }) =>
    api.post<{ material: Material; usage: Usage }>(`/site-memo/materials/${id}/use`, dto).then((r) => r.data),
  restockMaterial: (id: number, dto: UsageInput) =>
    api.post<{ material: Material; usage: Usage }>(`/site-memo/materials/${id}/restock`, dto).then((r) => r.data),
  distribute: (id: number, dto: { moves: MoveInput[]; memo?: string; usedOn?: string }) =>
    api.post<{ material: Material; usages: Usage[] }>(`/site-memo/materials/${id}/distribute`, dto).then((r) => r.data),
  usages: (scope: { materialId?: number; zoneId?: number; siteId?: number }, limit = 100) =>
    api.post<Usage[]>('/site-memo/usages', { ...scope, limit }).then((r) => r.data),
  undoUsage: (id: number) => api.post<{ material: Material }>(`/site-memo/usages/${id}/undo`).then((r) => r.data),
  deleteMaterial: (id: number) => api.post(`/site-memo/materials/${id}/delete`).then((r) => r.data),

  presets: () => api.get<Preset[]>('/site-memo/presets').then((r) => r.data),
  createPreset: (dto: { workType: SiteWorkType; name: string; defaultUnit?: string }) =>
    api.post<Preset>('/site-memo/presets/create', dto).then((r) => r.data),
  updatePreset: (id: number, dto: Partial<{ name: string; defaultUnit: string; hidden: boolean }>) =>
    api.post<Preset>(`/site-memo/presets/${id}/update`, dto).then((r) => r.data),
  deletePreset: (id: number) => api.post(`/site-memo/presets/${id}/delete`).then((r) => r.data),
  resetPresets: () => api.post<Preset[]>('/site-memo/presets/reset').then((r) => r.data),

  uploadPhotos: (files: { uri: string; name: string; type: string }[]) => {
    const form = new FormData();
    files.forEach((f) => form.append('photos', f as unknown as Blob));
    return api
      .post<{ photos: SitePhoto[] }>('/site-memo/upload-photos', form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 30000 })
      .then((r) => r.data.photos);
  },
};
