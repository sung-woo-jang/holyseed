import { api } from '../lib/api';

export type SiteWorkType = 'ROOF' | 'PARKING' | 'ETC';
export type SiteStatus = 'ACTIVE' | 'DONE';
export type MaterialStatus = 'NEW' | 'IN_USE' | 'LEFTOVER' | 'DAMAGED';

export interface SitePhoto {
  filename: string;
  path: string;
  url: string;
}

export type StatusCounts = Record<MaterialStatus, number>;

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
  damagedCount: number;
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
  counts: StatusCounts;
  materialCount: number;
}

export interface Material {
  id: number;
  zoneId: number;
  name: string;
  spec: string | null;
  quantity: number;
  unit: string;
  status: MaterialStatus;
  memo: string | null;
  photos: SitePhoto[];
  updatedAt: string;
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
    total: number;
    byStatus: StatusCounts;
    zones: { zoneId: number; zoneName: string; byStatus: StatusCounts }[];
  }[];
  damaged: { name: string; quantity: number; unit: string; zoneId: number; zoneName: string; memo: string | null }[];
  zoneTotals: { zoneId: number; name: string; count: number }[];
  text: string;
}

export interface MaterialInput {
  zoneId: number;
  name: string;
  spec?: string;
  quantity?: number;
  unit?: string;
  status?: MaterialStatus;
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
  updateMaterial: (id: number, dto: Partial<Omit<MaterialInput, 'spec' | 'memo'>> & { spec?: string | null; memo?: string | null }) =>
    api.post<Material>(`/site-memo/materials/${id}/update`, dto).then((r) => r.data),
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
