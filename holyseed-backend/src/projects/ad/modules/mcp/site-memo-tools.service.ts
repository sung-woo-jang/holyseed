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
          '현장 자재 메모의 모든 현장(옥상방수·주차장 바닥 등)을 조회합니다. 진행 중 현장이 먼저, 최근 활동순. 각 현장의 구역 수·자재 종류 수가 함께 옵니다.',
        inputSchema: {},
      },
      () => run(async (api) => this.unwrap(await api.get('/site-memo/sites'))),
    );

    registerTool(
      'site_memo_get_site',
      {
        title: '현장 상세',
        description:
          '현장 한 곳의 자재 목록과 구역 목록을 조회합니다. 자재는 현장 단위로 등록되고 수량이 칸으로 나뉩니다: storage(현장 보관 — 구역에 안 나눈 양), slots[](구역별 quantity 남음·used 사용), assigned(구역 남음 합), used(사용 합), remaining(남음 = 보관 + 구역), total(총 = 남음 + 사용). zones[].items는 구역별로 나눈 자재 요약, storageItems는 현장 보관 칸 요약입니다.',
        inputSchema: { siteId: z.number().int().describe('현장 id (site_memo_list_sites에서 확인)') },
      },
      ({ siteId }) => post('/sites/detail', { id: siteId }),
    );

    registerTool(
      'site_memo_get_zone',
      {
        title: '구역 상세',
        description:
          '구역 한 곳에 나눈 자재(items: quantity 이 구역 남음, zoneUsed 이 구역 사용, allotted 배정 = 남음 + 사용)와, 현장 보관에서 이 구역으로 가져올 수 있는 자재(available, storage > 0), 같은 현장 구역 목록(siblings)을 조회합니다.',
        inputSchema: { zoneId: z.number().int().describe('구역 id (site_memo_get_site에서 확인)') },
      },
      ({ zoneId }) => post('/zones/detail', { id: zoneId }),
    );

    registerTool(
      'site_memo_get_material',
      {
        title: '자재 상세',
        description:
          '현장 자재 한 줄의 칸별 수량(storage 현장 보관 남음·storageUsed 보관에서 쓴 양, slots[] 구역별 남음·사용)과 합계, 현장 구역 목록을 조회합니다.',
        inputSchema: { materialId: z.number().int().describe('자재 id (site_memo_get_site에서 확인)') },
      },
      ({ materialId }) => post('/materials/detail', { id: materialId }),
    );

    registerTool(
      'site_memo_get_summary',
      {
        title: '현장 요약',
        description:
          '현장 자재별 총·현장 보관·구역별 남음·사용과 구역별 남은 자재(zoneTotals), 다 쓴 것(finished) 목록을 돌려줍니다. text 필드는 카톡에 그대로 붙여 넣을 수 있는 요약문입니다.',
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
        title: '현장 자재 등록',
        description:
          '현장에 자재 한 줄을 등록합니다(구역이 아니라 현장 단위). quantity는 처음 들어온 수량이고 전부 현장 보관(storage)으로 들어갑니다. 구역에 나누려면 site_memo_distribute, 쓰면 site_memo_use_material. 같은 이름 자재를 두 번 등록하지 말고 더 들어오면 site_memo_restock_material을 쓰세요. 기본값은 수량 1, 단위 개. 사진은 앱에서만 첨부할 수 있습니다.',
        inputSchema: {
          siteId: z.number().int(),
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
          '쓴 만큼 칸에서 차감하고 사용 기록을 남깁니다(예: A구역에서 우레탄 중도 3통 사용). zoneId는 쓴 구역이고, 생략하면 현장 보관에서 차감합니다. amount가 그 칸 남은 양보다 많으면 거부됩니다. usedOn은 쓴 날(YYYY-MM-DD, 기본 오늘). 결과로 갱신된 자재 집계와 기록(usage.id)이 옵니다. 잘못 넣었으면 site_memo_list_usages로 id를 찾아 site_memo_undo_usage로 되돌리세요.',
        inputSchema: {
          materialId: z.number().int().describe('자재 id (site_memo_get_site에서 확인)'),
          zoneId: z.number().int().optional().describe('쓴 구역 id — 생략하면 현장 보관'),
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
          '자재가 더 들어왔을 때 현장 보관(storage)에 amount만큼 더하고 입고 기록을 남깁니다. 총(total)도 그만큼 늘어납니다. 구역으로 보내려면 이어서 site_memo_distribute.',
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
      'site_memo_distribute',
      {
        title: '구역에 나누기·옮기기',
        description:
          '자재 수량을 칸 사이로 옮깁니다(총은 그대로). fromZoneId/toZoneId를 생략하면 현장 보관입니다 — 보관 → 구역(나누기), 구역 → 보관(돌려보내기), 구역 → 구역(옮기기). 여러 이동을 한 번에 보낼 수 있고 하나라도 보내는 칸이 모자라면 전부 취소됩니다. 이동마다 MOVE 기록이 남아 개별로 되돌릴 수 있습니다.',
        inputSchema: {
          materialId: z.number().int(),
          moves: z
            .array(
              z.object({
                fromZoneId: z.number().int().optional().describe('보내는 구역 id — 생략하면 현장 보관'),
                toZoneId: z.number().int().optional().describe('받는 구역 id — 생략하면 현장 보관'),
                amount: z.number().positive(),
              }),
            )
            .min(1),
          memo: z.string().optional(),
          usedOn: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
        },
      },
      ({ materialId, ...dto }) => post(`/materials/${materialId}/distribute`, dto),
    );

    registerTool(
      'site_memo_adjust_material',
      {
        title: '칸 수량 보정',
        description:
          '실제로 세어 본 남은 양이 기록과 다를 때 그 칸(zoneId 구역, 생략하면 현장 보관)의 남은 수량을 quantity로 맞춥니다. 차이만큼 보정(ADJUST) 기록이 남고 되돌릴 수 있습니다. 쓴 양은 site_memo_use_material로 기록하세요.',
        inputSchema: {
          materialId: z.number().int(),
          zoneId: z.number().int().optional().describe('맞출 구역 id — 생략하면 현장 보관'),
          quantity: z.number().min(0).describe('그 칸의 실제 남은 수량'),
          memo: z.string().optional(),
        },
      },
      ({ materialId, ...dto }) => post(`/materials/${materialId}/adjust`, dto),
    );

    registerTool(
      'site_memo_list_usages',
      {
        title: '사용·입고 기록 조회',
        description:
          '사용(USE)·입고(RESTOCK)·나누기/옮기기(MOVE)·보정(ADJUST) 기록을 최신순으로 조회합니다. materialId / zoneId / siteId 중 하나로 범위를 정하세요(구역 범위는 그 구역이 받거나 보낸 기록 모두). 각 기록에 날짜(usedOn)·양(amount)·칸(zoneName, MOVE는 fromZoneName → zoneName)·메모가 있습니다.',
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
          '기록 하나를 되돌려 그 기록이 바꾼 칸 수량을 원상복구하고 기록을 지웁니다. 사용이면 그 칸이 다시 늘고, 입고는 현장 보관에서, 나누기는 받은 칸에서 다시 빼서 보낸 칸으로 돌립니다(이미 써서 모자라면 거부).',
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
          '현장 자재 한 줄의 이름·규격·단위·메모를 고칩니다. 보낸 항목만 바뀌고 기존 사진은 유지됩니다. 수량은 이 도구가 아니라 사용(site_memo_use_material)·입고(site_memo_restock_material)·나누기(site_memo_distribute)·보정(site_memo_adjust_material)으로 바꾸세요. 자재를 지우는 도구는 없습니다(앱에서 삭제).',
        inputSchema: {
          materialId: z.number().int().describe('자재 id (site_memo_get_site에서 확인)'),
          name: z.string().optional(),
          spec: z.string().optional(),
          unit: z.string().optional(),
          memo: z.string().optional(),
        },
      },
      ({ materialId, ...dto }) => post(`/materials/${materialId}/update`, dto),
    );
  }
}
