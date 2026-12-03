import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AxiosInstance } from 'axios';
import { z } from 'zod';

const WORK_TYPE = z.enum(['ROOF', 'PARKING', 'ETC']);

/**
 * 잡기능 「현장 자재 메모」 MCP 도구 — 소유자 전용이 아니라 로그인 계정별 데이터라서 모든 토큰에 노출한다.
 * 도구는 토큰 소유 계정 명의의 내부 JWT로 /api/ad/site-memo REST를 호출하므로 소유 확인(남의 현장 403)이 그대로 적용된다.
 * AD MCP 규칙대로 삭제 계열은 뺀다. 사진 업로드도 MCP로는 하지 않는다(앱에서만).
 */
@Injectable()
export class SiteMemoToolsMcpService {
  private ok(payload: unknown) {
    return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] };
  }

  private fail(e: unknown) {
    const msg = (e as any)?.response?.data?.message ?? (e instanceof Error ? e.message : '요청에 실패했습니다.');
    return {
      content: [{ type: 'text' as const, text: `오류: ${Array.isArray(msg) ? msg.join(', ') : msg}` }],
      isError: true,
    };
  }

  private unwrap(res: { data: any }) {
    return res.data?.data ?? res.data;
  }

  /** getApi는 요청마다 새로 받는다 (공유 상태에 보관하지 않음) */
  registerTools(server: McpServer, getApi: () => AxiosInstance): void {
    const registerTool = (name: string, config: unknown, handler: (args: any) => unknown) =>
      (server.registerTool as any)(name, config, handler);
    const run = async (fn: (api: AxiosInstance) => Promise<unknown>) => {
      try {
        return this.ok(await fn(getApi()));
      } catch (e) {
        return this.fail(e);
      }
    };
    const post = (path: string, body?: unknown) =>
      run(async (api) => this.unwrap(await api.post(`/site-memo${path}`, body ?? {})));

    // ── 조회 ──
    registerTool(
      'site_memo_list_sites',
      {
        title: '현장 목록',
        description:
          '현장 자재 메모의 모든 현장(옥상방수·주차장 바닥 등)을 조회합니다. 진행 중 현장이 먼저, 최근 수정순. 각 현장의 구역 수·자재 줄 수가 함께 옵니다.',
        inputSchema: {},
      },
      () => run(async (api) => this.unwrap(await api.get('/site-memo/sites'))),
    );

    registerTool(
      'site_memo_get_site',
      {
        title: '현장 상세',
        description:
          '현장 한 곳의 구역 목록과 구역별 자재 줄 수(materialCount)·다 쓴 줄 수(emptyCount: 미사용 0)를 조회합니다.',
        inputSchema: { siteId: z.number().int().describe('현장 id (site_memo_list_sites에서 확인)') },
      },
      ({ siteId }) => post('/sites/detail', { id: siteId }),
    );

    registerTool(
      'site_memo_get_zone',
      {
        title: '구역 상세',
        description:
          '구역 한 곳의 자재 목록(이름·규격·단위·메모·사진 URL과 수량 3종: unused 미사용 / used 사용 / total 총 = 미사용 + 사용)을 조회합니다. 같은 현장의 다른 구역(siblings)도 함께 옵니다. 자재 id는 사용·입고·수정할 때 씁니다.',
        inputSchema: { zoneId: z.number().int().describe('구역 id (site_memo_get_site에서 확인)') },
      },
      ({ zoneId }) => post('/zones/detail', { id: zoneId }),
    );

    registerTool(
      'site_memo_get_summary',
      {
        title: '현장 요약',
        description:
          '현장 전체 자재를 자재+단위별로 합산해 미사용·사용·총 수량과 구역별 분포, 다 쓴 것(finished) 목록을 돌려줍니다. text 필드는 카톡에 그대로 붙여 넣을 수 있는 요약문입니다.',
        inputSchema: { siteId: z.number().int().describe('현장 id') },
      },
      ({ siteId }) => post('/sites/summary', { id: siteId }),
    );

    registerTool(
      'site_memo_list_presets',
      {
        title: '추천 자재 목록',
        description:
          '공종(ROOF 옥상방수 / PARKING 주차장 바닥 / ETC 기타)별 추천 자재와 기본 단위를 조회합니다. hidden=true는 앱 칩에서 숨긴 항목입니다.',
        inputSchema: {},
      },
      () => run(async (api) => this.unwrap(await api.get('/site-memo/presets'))),
    );

    // ── 입력 ──
    registerTool(
      'site_memo_create_site',
      {
        title: '현장 만들기',
        description: '새 현장을 만듭니다. 공종은 ROOF(옥상방수) / PARKING(주차장 바닥) / ETC(기타).',
        inputSchema: {
          name: z.string().describe('현장 이름 (예: 계산동 ○○아파트)'),
          workType: WORK_TYPE,
          address: z.string().optional(),
          memo: z.string().optional(),
        },
      },
      (args) => post('/sites/create', args),
    );

    registerTool(
      'site_memo_create_zone',
      {
        title: '구역 추가',
        description: '현장에 구역을 추가합니다 (예: 옥상 A, B1 주차장 1구역). 마지막 순서로 붙습니다.',
        inputSchema: { siteId: z.number().int(), name: z.string().describe('구역 이름') },
      },
      (args) => post('/zones/create', args),
    );

    registerTool(
      'site_memo_add_material',
      {
        title: '자재 추가',
        description:
          '구역에 자재 한 줄을 등록합니다. quantity는 처음 들어온 총 개수(=미사용)이고, 쓴 만큼은 site_memo_use_material로 차감합니다(상태 구분 없음). 기본값은 수량 1, 단위 개. 사진은 앱에서만 첨부할 수 있습니다.',
        inputSchema: {
          zoneId: z.number().int(),
          name: z.string().describe('자재 이름 (예: 우레탄 중도). 추천 목록 이름을 쓰면 일관됩니다'),
          spec: z.string().optional().describe('규격 (예: 20kg 세트)'),
          quantity: z.number().min(0).optional().describe('처음 들어온 총 개수'),
          unit: z.string().optional().describe('단위: 통·kg·말·롤·포·개 등'),
          memo: z.string().optional(),
        },
      },
      (args) => post('/materials/create', args),
    );

    // ── 사용·입고 기록 ──
    registerTool(
      'site_memo_use_material',
      {
        title: '자재 사용 기록',
        description:
          '쓴 만큼 미사용 수량에서 차감하고 사용 기록을 남깁니다(예: 우레탄 중도 3통 사용). amount는 이번에 쓴 양(0보다 큼)이며 미사용보다 많으면 거부됩니다. usedOn은 쓴 날(YYYY-MM-DD, 기본 오늘). 결과로 갱신된 unused·used·total과 기록(usage.id)이 옵니다. 잘못 넣었으면 site_memo_list_usages로 id를 찾아 site_memo_undo_usage로 되돌리세요.',
        inputSchema: {
          materialId: z.number().int().describe('자재 id (site_memo_get_zone에서 확인)'),
          amount: z.number().positive().describe('이번에 쓴 양'),
          memo: z.string().optional(),
          usedOn: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional()
            .describe('쓴 날 YYYY-MM-DD'),
        },
      },
      ({ materialId, ...dto }) => post(`/materials/${materialId}/use`, dto),
    );

    registerTool(
      'site_memo_restock_material',
      {
        title: '자재 입고 기록',
        description:
          '자재가 더 들어왔을 때 미사용 수량에 amount만큼 더하고 입고 기록을 남깁니다. 총(total)도 그만큼 늘어납니다.',
        inputSchema: {
          materialId: z.number().int(),
          amount: z.number().positive().describe('새로 들어온 양'),
          memo: z.string().optional(),
          usedOn: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional()
            .describe('들어온 날 YYYY-MM-DD'),
        },
      },
      ({ materialId, ...dto }) => post(`/materials/${materialId}/restock`, dto),
    );

    registerTool(
      'site_memo_list_usages',
      {
        title: '사용·입고 기록 조회',
        description:
          '사용(USE)·입고(RESTOCK)·보정(ADJUST) 기록을 최신순으로 조회합니다. materialId / zoneId / siteId 중 하나로 범위를 정하세요. 각 기록에 날짜(usedOn)·양(amount)·기록 직후 미사용(afterQuantity)·메모가 있습니다.',
        inputSchema: {
          materialId: z.number().int().optional(),
          zoneId: z.number().int().optional(),
          siteId: z.number().int().optional(),
          limit: z.number().int().min(1).max(300).optional().describe('기본 100'),
        },
      },
      (args) => post('/usages', args),
    );

    registerTool(
      'site_memo_undo_usage',
      {
        title: '사용·입고 기록 되돌리기',
        description:
          '기록 하나를 되돌려 수량을 원상복구하고 그 기록을 지웁니다. 사용 기록이면 미사용이 다시 늘고, 입고 기록이면 줄어듭니다(이미 써서 모자라면 거부).',
        inputSchema: { usageId: z.number().int().describe('site_memo_list_usages의 기록 id') },
      },
      ({ usageId }) => post(`/usages/${usageId}/undo`),
    );

    registerTool(
      'site_memo_create_preset',
      {
        title: '추천 자재 추가',
        description: '공종별 추천 자재 목록에 자재 이름과 기본 단위를 추가합니다.',
        inputSchema: { workType: WORK_TYPE, name: z.string(), defaultUnit: z.string().optional() },
      },
      (args) => post('/presets/create', args),
    );

    // ── 수정 (삭제는 제공하지 않음) ──
    registerTool(
      'site_memo_update_site',
      {
        title: '현장 수정',
        description:
          '현장 이름·공종·주소·메모를 고치거나 status로 완료 처리(DONE) / 진행 중 복귀(ACTIVE)합니다. 보낸 항목만 바뀝니다.',
        inputSchema: {
          siteId: z.number().int(),
          name: z.string().optional(),
          workType: WORK_TYPE.optional(),
          address: z.string().optional(),
          memo: z.string().optional(),
          status: z.enum(['ACTIVE', 'DONE']).optional(),
        },
      },
      ({ siteId, ...dto }) => post(`/sites/${siteId}/update`, dto),
    );

    registerTool(
      'site_memo_update_zone',
      {
        title: '구역 수정',
        description: '구역 이름이나 메모를 고칩니다. 보낸 항목만 바뀝니다 (기존 사진은 유지).',
        inputSchema: { zoneId: z.number().int(), name: z.string().optional(), memo: z.string().optional() },
      },
      ({ zoneId, ...dto }) => post(`/zones/${zoneId}/update`, dto),
    );

    registerTool(
      'site_memo_update_material',
      {
        title: '자재 수정',
        description:
          '자재 한 줄의 이름·규격·단위·메모를 고치거나 같은 현장의 다른 구역(zoneId)으로 옮깁니다. 보낸 항목만 바뀌고 기존 사진은 유지됩니다. 쓴 수량·들어온 수량은 이 도구가 아니라 site_memo_use_material / site_memo_restock_material로 기록하세요(수량을 직접 보내면 보정 기록이 남습니다). 자재를 지우는 도구는 없습니다(앱에서 삭제).',
        inputSchema: {
          materialId: z.number().int().describe('자재 id (site_memo_get_zone에서 확인)'),
          name: z.string().optional(),
          spec: z.string().optional(),
          unit: z.string().optional(),
          memo: z.string().optional(),
          zoneId: z.number().int().optional().describe('옮길 구역 id (같은 현장 안에서만)'),
        },
      },
      ({ materialId, ...dto }) => post(`/materials/${materialId}/update`, dto),
    );
  }
}
