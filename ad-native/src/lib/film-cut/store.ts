import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import type { FilmPiece, PlacedRect } from './packer';

/** 필름 재단 프로젝트 — 이 기기에만 저장 (서버 없음). 바꿀 때마다 바로 저장 */
export interface FilmProject {
  id: string;
  name: string;
  filmWidth: number;
  /** 롤 길이(mm) — 넘으면 경고만 */
  rollLength: number;
  gap: number;
  allowRotation: boolean;
  pieces: FilmPiece[];
  /** 재단 완료한 조각 자리 (키 = `${pieceId}:${i}`) */
  done: Record<string, PlacedRect>;
  createdAt: number;
  updatedAt: number;
}

interface FileShape {
  version: 1;
  projects: FilmProject[];
  /** 새 프로젝트 기본값 = 마지막으로 쓴 필름 설정 */
  lastFilm?: { filmWidth: number; rollLength: number; gap: number; allowRotation: boolean };
}

const WEB_KEY = 'tools_filmCut';
const FILE = `${FileSystem.documentDirectory ?? ''}tools-film-cut.json`;
const isWeb = Platform.OS === 'web';

async function readFile(): Promise<FileShape | null> {
  try {
    if (isWeb) {
      const raw = window.localStorage.getItem(WEB_KEY);
      return raw ? (JSON.parse(raw) as FileShape) : null;
    }
    const info = await FileSystem.getInfoAsync(FILE);
    if (!info.exists) return null;
    return JSON.parse(await FileSystem.readAsStringAsync(FILE)) as FileShape;
  } catch (e) {
    console.warn('[filmCut] 불러오기 실패', e);
    return null;
  }
}

let writeTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleWrite(data: FileShape) {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    const raw = JSON.stringify(data);
    if (isWeb) {
      try {
        window.localStorage.setItem(WEB_KEY, raw);
      } catch (e) {
        console.warn('[filmCut] 저장 실패', e);
      }
      return;
    }
    FileSystem.writeAsStringAsync(FILE, raw).catch((e) => console.warn('[filmCut] 저장 실패', e));
  }, 250);
}

export function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

const DEFAULT_FILM = { filmWidth: 1220, rollLength: 50000, gap: 0, allowRotation: true };

interface FilmCutState {
  ready: boolean;
  projects: FilmProject[];
  lastFilm: FileShape['lastFilm'];
  load: () => Promise<void>;
  create: (name: string) => string;
  update: (id: string, fn: (p: FilmProject) => FilmProject) => void;
  remove: (id: string) => void;
  duplicate: (id: string) => string | null;
}

export const useFilmCutStore = create<FilmCutState>((set, get) => {
  function commit(projects: FilmProject[], lastFilm = get().lastFilm) {
    set({ projects, lastFilm });
    scheduleWrite({ version: 1, projects, lastFilm });
  }
  return {
    ready: false,
    projects: [],
    lastFilm: undefined,

    load: async () => {
      if (get().ready) return;
      const data = await readFile();
      set({ ready: true, projects: data?.projects ?? [], lastFilm: data?.lastFilm });
    },

    create: (name) => {
      const id = newId();
      const now = Date.now();
      const film = get().lastFilm ?? DEFAULT_FILM;
      commit([{ id, name, ...film, pieces: [], done: {}, createdAt: now, updatedAt: now }, ...get().projects]);
      return id;
    },

    update: (id, fn) => {
      let lastFilm = get().lastFilm;
      const projects = get().projects.map((p) => {
        if (p.id !== id) return p;
        const next = { ...fn(p), updatedAt: Date.now() };
        lastFilm = { filmWidth: next.filmWidth, rollLength: next.rollLength, gap: next.gap, allowRotation: next.allowRotation };
        return next;
      });
      commit(projects, lastFilm);
    },

    remove: (id) => commit(get().projects.filter((p) => p.id !== id)),

    duplicate: (id) => {
      const src = get().projects.find((p) => p.id === id);
      if (!src) return null;
      const nid = newId();
      const now = Date.now();
      commit([{ ...src, id: nid, name: `${src.name} 복사본`, done: {}, createdAt: now, updatedAt: now }, ...get().projects]);
      return nid;
    },
  };
});
