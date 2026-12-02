import type { QueryClient } from '@tanstack/react-query';

/** 현장 자재 메모는 목록·상세·요약이 서로 집계를 공유하므로 하나라도 바뀌면 전부 새로 불러온다 */
export function invalidateSiteMemo(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ['site-memo'] });
}
