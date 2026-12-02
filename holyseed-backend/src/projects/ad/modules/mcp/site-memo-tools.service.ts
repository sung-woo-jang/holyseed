import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AxiosInstance } from 'axios';
import { z } from 'zod';

const WORK_TYPE = z.enum(['ROOF', 'PARKING', 'ETC']);
const MATERIAL_STATUS = z.enum(['NEW', 'IN_USE', 'LEFTOVER', 'DAMAGED']);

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
    return { content: [{ type: 'text' as const, text: `오류: ${Array.isArray(msg) ? msg.join(', ') : msg}` }], isError: true };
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
    const post = (path: string, body?: unknown) => run(async (api) => this.unwrap(await api.post(`/site-memo${path}`, body ?? {})));

    // ── 조회 ──
    registerTool(
      'site_memo_list_sites',
      {
        title: '현장 목록',
        description:
          '현장 자재 메모의 모든 현장(옥상방수·주차장 바닥 등)을 조회합니다. 진행 중 현장이 먼저, 최근 수정순. 각 현장의 구역 수·자재 줄 수·불량·파손(damagedCount) 개수가 함께 옵니다.',
        inputSchema: {},
      },
      () => run(async (api) => this.unwrap(await api.get('/site-memo/sites'))),
    );

    registerTool(
      'site_memo_get_site',
      {
        title: '현장 상세',
        description: '현장 한 곳의 구역 목록과 구역별 상태 개수(counts: NEW 미개봉 / IN_USE 사용 중 / LEFTOVER 잔량 / DAMAGED 불량·파손)를 조회합니다.',
        inputSchema: { siteId: z.number().int().describe('현장 id (site_memo_list_sites에서 확인)') },
      },
      ({ siteId }) => post('/sites/detail', { id: siteId }),
    );

    registerTool(
      'site_memo_get_zone',
      {
        title: '구역 상세',
        description:
          '구역 한 곳의 자재 목록(이름·규격·수량·단위·상태·메모·사진 URL)을 조회합니다. 같은 현장의 다른 구역(siblings)도 함께 옵니다. 자재 id는 수정할 때 씁니다.',
        inputSchema: { zoneId: z.number().int().describe('구역 id (site_memo_get_site에서 확인)') },
      },
      ({ zoneId }) => post('/zones/detail', { id: zoneId }),
    );

    registerTool(
      'site_memo_get_summary',
      {
        title: '현장 요약',
        description:
          '현장 전체 자재를 자재+단위별로 합산하고 상태별 수량·구역별 분포·불량·파손 목록을 돌려줍니다. text 필드는 카톡에 그대로 붙여 넣을 수 있는 요약문입니다.',
        inputSchema: { siteId: z.number().int().describe('현장 id') },
      },
      ({ siteId }) => post('/sites/summary', { id: siteId }),
    );

    registerTool(
      'site_memo_list_presets',
      {
        title: '추천 자재 목록',
        description: '공종(ROOF 옥상방수 / PARKING 주차장 바닥 / ETC 기타)별 추천 자재와 기본 단위를 조회합니다. hidden=true는 앱 칩에서 숨긴 항목입니다.',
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
          '구역에 자재 한 줄을 추가합니다. 같은 자재라도 상태가 다르면 따로 한 줄로 넣습니다(예: 우레탄 중도 미개봉 10통, 사용 중 2통). 상태 NEW 미개봉 / IN_USE 사용 중 / LEFTOVER 잔량 / DAMAGED 불량·파손. 기본값은 수량 1, 단위 개, 상태 NEW. 사진은 앱에서만 첨부할 수 있습니다.',
        inputSchema: {
          zoneId: z.number().int(),
          name: z.string().describe('자재 이름 (예: 우레탄 중도). 추천 목록 이름을 쓰면 일관됩니다'),
          spec: z.string().optional().describe('규격 (예: 20kg 세트)'),
          quantity: z.number().min(0).optional(),
          unit: z.string().optional().describe('단위: 통·kg·말·롤·포·개 등'),
          status: MATERIAL_STATUS.optional(),
          memo: z.string().optional(),
        },
      },
      (args) => post('/materials/create', args),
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
        description: '현장 이름·공종·주소·메모를 고치거나 status로 완료 처리(DONE) / 진행 중 복귀(ACTIVE)합니다. 보낸 항목만 바뀝니다.',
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
          '자재 한 줄의 수량·상태·단위·규격·메모·이름을 고치거나 같은 현장의 다른 구역(zoneId)으로 옮깁니다. 보낸 항목만 바뀌고 기존 사진은 유지됩니다. 수량은 증감이 아니라 바뀐 뒤의 값을 보내세요. 자재를 지우는 도구는 없습니다(앱에서 삭제).',
        inputSchema: {
          materialId: z.number().int().describe('자재 id (site_memo_get_zone에서 확인)'),
          name: z.string().optional(),
          spec: z.string().optional(),
          quantity: z.number().min(0).optional(),
          unit: z.string().optional(),
          status: MATERIAL_STATUS.optional(),
          memo: z.string().optional(),
          zoneId: z.number().int().optional().describe('옮길 구역 id (같은 현장 안에서만)'),
        },
      },
      ({ materialId, ...dto }) => post(`/materials/${materialId}/update`, dto),
    );
  }
}
