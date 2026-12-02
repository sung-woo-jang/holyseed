import { MaterialStatus, SiteWorkType } from './entities';

export const STATUS_LABEL: Record<MaterialStatus, string> = {
  [MaterialStatus.NEW]: '미개봉',
  [MaterialStatus.IN_USE]: '사용 중',
  [MaterialStatus.LEFTOVER]: '잔량',
  [MaterialStatus.DAMAGED]: '불량·파손',
};

export const STATUS_ORDER: MaterialStatus[] = [
  MaterialStatus.NEW,
  MaterialStatus.IN_USE,
  MaterialStatus.LEFTOVER,
  MaterialStatus.DAMAGED,
];

export const WORK_TYPE_LABEL: Record<SiteWorkType, string> = {
  [SiteWorkType.ROOF]: '옥상방수',
  [SiteWorkType.PARKING]: '주차장 바닥',
  [SiteWorkType.ETC]: '기타',
};

/** 추천 자재 목록 — 사용자가 처음 조회할 때 이 값이 복사된다 */
export const DEFAULT_PRESETS: { workType: SiteWorkType; name: string; unit: string }[] = [
  { workType: SiteWorkType.ROOF, name: '우레탄 하도(프라이머)', unit: '통' },
  { workType: SiteWorkType.ROOF, name: '우레탄 중도', unit: '통' },
  { workType: SiteWorkType.ROOF, name: '우레탄 상도(탑코트)', unit: '통' },
  { workType: SiteWorkType.ROOF, name: '보강포(부직포)', unit: '롤' },
  { workType: SiteWorkType.ROOF, name: '시트 방수재', unit: '롤' },
  { workType: SiteWorkType.ROOF, name: '실링재', unit: '개' },
  { workType: SiteWorkType.ROOF, name: '신너', unit: '말' },
  { workType: SiteWorkType.ROOF, name: '퍼티', unit: '포' },
  { workType: SiteWorkType.PARKING, name: '에폭시 하도', unit: '통' },
  { workType: SiteWorkType.PARKING, name: '에폭시 중도', unit: '통' },
  { workType: SiteWorkType.PARKING, name: '에폭시 상도', unit: '통' },
  { workType: SiteWorkType.PARKING, name: '에폭시 라이닝', unit: '통' },
  { workType: SiteWorkType.PARKING, name: '셀프레벨링 몰탈', unit: '포' },
  { workType: SiteWorkType.PARKING, name: '표면강화제', unit: '통' },
  { workType: SiteWorkType.PARKING, name: '규사(미끄럼 방지)', unit: '포' },
  { workType: SiteWorkType.PARKING, name: '줄눈재', unit: '개' },
];
