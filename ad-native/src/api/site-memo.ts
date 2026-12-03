import { api } from '../lib/api';

export type SiteWorkType = 'ROOF' | 'PARKING' | 'ETC';
export type SiteStatus = 'ACTIVE' | 'DONE';
export type UsageKind = 'USE' | 'RESTOCK' | 'ADJUST';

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

export interface ZoneListItem extends Zone {
  materialCount: number;
  /** 미사용이 0인 자재 줄 수 */
  emptyCount: number;
}

export interface Material {
  id: number;
  zoneId: number;
  name: string;
  spec: string | null;
  /** 미사용 (= unused) */
  quantity: number;
  unit: string;
  memo: string | null;
  photos: SitePhoto[];
  updatedAt: string;
  initialQuantity: number;
  unused: number;
  used: number;
  /** 총 = 미사용 + 사용 */
  total: number;
}

export interface Usage {
  id: number;
  materialId: number;
  kind: UsageKind;
  amount: number;
  afterQuantity: number;
  memo: string | null;
  usedOn: string;
  createdAt: string;
  materialName: string;
  unit: string;
  zoneId: number;
  zoneName: string;
}

export interface UsageInput {
  amount: number;
  memo?: string;
  usedOn?: string;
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
  items: {
    name: string;
    unit: string;
    unused: number;
    used: number;
    total: number;
    zones: { zoneId: number; zoneName: string; unused: number; used: number; total: number }[];
  }[];
  /** 다 쓴 것: 미사용 0이고 사용 기록이 있는 자재 */
  finished: { name: string; unit: string; used: number }[];
  zoneTotals: { zoneId: number; name: string; count: number }[];
  text: string;
}

export interface MaterialInput {
  zoneId: number;
  name: string;
  spec?: string;
  /** 처음 들어온 총 개수 */
  quantity?: number;
  unit?: string;
  memo?: string;
  photos?: SitePhoto[];
}

export const siteMemoApi = {
  sites: () => api.get<SiteListItem[]>('/site-memo/sites').then((r) => r.data),
  createSite: (dto: { name: string; workType: SiteWorkType; address?: string; memo?: string }) =>
    api.post<Site>('/site-memo/sites/create', dto).then((r) => r.data),
  site: (id: number) => api.post<{ site: Site; zones: ZoneListItem[] }>('/site-memo/sites/detail', { id }).then((r) => r.data),
  summary: (id: number) => api.post<SiteSummary>('/site-memo/sites/summary', { id }).then((r) => r.data),
  updateSite: (id: number, dto: Partial<{ name: string; workType: SiteWorkType; address: string | null; memo: string | null; status: SiteStatus }>) =>
    api.post<Site>(`/site-memo/sites/${id}/update`, dto).then((r) => r.data),
  deleteSite: (id: number) => api.post(`/site-memo/sites/${id}/delete`).then((r) => r.data),

  createZone: (siteId: number, name: string) => api.post<Zone>('/site-memo/zones/create', { siteId, name }).then((r) => r.data),
  zone: (id: number) =>
    api
      .post<{ zone: Zone; site: { id: number; name: string; workType: SiteWorkType }; materials: Material[]; siblings: { id: number; name: string }[] }>(
        '/site-memo/zones/detail',
        { id },
      )
      .then((r) => r.data),
  updateZone: (id: number, dto: Partial<{ name: string; memo: string | null; photos: SitePhoto[] }>) =>
    api.post<Zone>(`/site-memo/zones/${id}/update`, dto).then((r) => r.data),
  deleteZone: (id: number) => api.post(`/site-memo/zones/${id}/delete`).then((r) => r.data),

  createMaterial: (dto: MaterialInput) => api.post<Material>('/site-memo/materials/create', dto).then((r) => r.data),
  updateMaterial: (id: number, dto: Partial<Omit<MaterialInput, 'spec' | 'memo' | 'quantity'>> & { spec?: string | null; memo?: string | null }) =>
    api.post<Material>(`/site-memo/materials/${id}/update`, dto).then((r) => r.data),
  useMaterial: (id: number, dto: UsageInput) =>
    api.post<{ material: Material; usage: Usage }>(`/site-memo/materials/${id}/use`, dto).then((r) => r.data),
  restockMaterial: (id: number, dto: UsageInput) =>
    api.post<{ material: Material; usage: Usage }>(`/site-memo/materials/${id}/restock`, dto).then((r) => r.data),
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
