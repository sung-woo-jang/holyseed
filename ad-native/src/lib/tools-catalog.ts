import { TE } from './toss-emoji';
import type { ToolsStackParamList } from '../navigation/ToolsStack';

/**
 * "잡기능" 앱에 들어가는 도구 목록 — 새 도구는 화면을 ToolsStack에 등록한 뒤 여기에 한 줄 추가하면 홈에 나타남
 */
export interface ToolEntry {
  id: string;
  emojiCode: string;
  name: string;
  desc: string;
  route: keyof ToolsStackParamList;
}

export const TOOLS: ToolEntry[] = [
  { id: 'film-cut', emojiCode: TE.art, name: '필름 재단', desc: '조각 치수를 넣으면 배치도와 필요한 필름 길이를 계산', route: 'FilmProjects' },
  { id: 'site-memo', emojiCode: TE.folder, name: '현장 자재 메모', desc: '현장 자재를 등록하고 구역에 나눠 쓴 양·남은 양을 기록 (옥상방수·주차장 바닥)', route: 'SiteList' },
];
