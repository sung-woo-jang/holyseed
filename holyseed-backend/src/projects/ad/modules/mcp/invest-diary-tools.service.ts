import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AxiosInstance } from 'axios';
import { z } from 'zod';

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD 형식');

/**
 * 투자일기 MCP 도구 — 소유자 전용(owner-tools와 같은 게이트에서 등록). /api/ad/invest-diary REST를 소유자 명의로 호출한다.
 * AD MCP 규칙대로 삭제 도구는 두지 않고, 사진 업로드도 MCP로는 하지 않는다(앱에서만).
 */
@Injectable()
export class InvestDiaryToolsMcpService {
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
      run(async (api) => this.unwrap(await api.post(`/invest-diary${path}`, body ?? {})));

    registerTool(
      'invest_diary_days',
      {
        title: '투자일기 기간 목록',
        description:
          '기간별 일기·시세 요약(최신순). 날짜마다 일기 본문·사진 수, 종목별 종가·등락률(%), 총 평가액($), 일간 손익($·%). from/to 생략 시 최근 limit일(기본 60). 시세만 있고 일기가 없는 날도 포함(hasEntry=false). 미국 휴장일은 행이 없다.',
        inputSchema: {
          from: DATE.optional().describe('시작일 YYYY-MM-DD'),
          to: DATE.optional().describe('종료일 YYYY-MM-DD'),
          limit: z.number().int().min(1).max(400).optional().describe('최대 일수 (기본 60)'),
        },
      },
      (args) => post('/days', args),
    );

    registerTool(
      'invest_diary_get',
      {
        title: '투자일기 날짜 상세',
        description:
          '하루의 일기(본문·사진 URL) + 보유 종목별 시가·고가·저가·종가·거래량·전일 대비·내 수량·평단·평가액·평가손익(details). 날짜는 미국 거래일 기준.',
        inputSchema: { date: DATE.describe('YYYY-MM-DD') },
      },
      (args) => post('/day', args),
    );

    registerTool(
      'invest_diary_symbol_history',
      {
        title: '종목 일별 시세 이력',
        description:
          '한 종목의 최근 N일 일봉 이력(오래된 순): 시·고·저·종가, 거래량, 등락률, 그날 내 수량·평단·평가손익(수집 이후 값만), 일기 쓴 날 표시(hasEntry).',
        inputSchema: {
          symbol: z.string().describe('종목 심볼 (예: TQQQ)'),
          days: z.number().int().min(1).max(400).optional().describe('최근 N일 (기본 30)'),
        },
      },
      (args) => post('/symbol-history', args),
    );

    registerTool(
      'invest_diary_write',
      {
        title: '투자일기 쓰기·수정',
        description:
          '하루 한 편 일기 저장(없으면 생성, 있으면 수정). content를 생략하면 기존 본문 유지, 빈 문자열이면 본문을 비운다(최대 2000자). 미래 날짜 불가. 사진은 앱에서만 추가하며 이 도구는 건드리지 않는다. 삭제 도구는 없다.',
        inputSchema: {
          date: DATE.describe('YYYY-MM-DD'),
          content: z.string().max(2000).optional().describe('일기 본문'),
        },
      },
      ({ date, content }) => post('/entry', { date, content }),
    );

    registerTool(
      'invest_diary_collect',
      {
        title: '투자일기 시세 수집',
        description:
          '토스 보유 종목의 마지막 완결 일봉을 지금 저장(매일 KST 07:00에 자동 수집됨). backfillDays를 주면 과거 N일 시세도 채운다(보유 수량·평단은 과거 값을 몰라 비움). 같은 날 다시 실행해도 안전(덮어쓰기).',
        inputSchema: {
          backfillDays: z.number().int().min(1).max(200).optional().describe('과거 시세 백필 일수 (생략=최신 1일)'),
        },
      },
      (args) => post('/collect', args),
    );

    registerTool(
      'invest_diary_history',
      {
        title: '투자일기 과거 소급',
        description:
          '과거(기본 2026-07-01~) 시세와 내 보유 수량·평단을 소급. 원장+라오어·VR·모으기 거래로 일별 보유를 복원하고 현재 토스 보유·계좌 스냅샷과 대조해, 어긋남이 없다고 확인된 구간부터만 저장한다. apply 생략·false면 미리보기(저장 안 함, 종목별 verifiedFrom·mismatches 리포트). 확인 안 된 구간은 시세만 저장.',
        inputSchema: {
          since: DATE.optional().describe('소급 시작일 (기본 2026-07-01)'),
          apply: z.boolean().optional().describe('true면 저장, 생략하면 미리보기'),
        },
      },
      (args) => run(async (api) => this.unwrap(await api.post('/invest-diary/history', args, { timeout: 120000 }))),
    );

    registerTool(
      'invest_diary_settings',
      {
        title: '투자일기 설정',
        description:
          '수집 설정 조회·변경. excludedSymbols를 주면 수집 제외 종목을 그 목록으로 전체 교체하고, 생략하면 조회만. 응답: 수집 크론, 종목별 제외 여부, 마지막 수집 시각·결과, 저장된 시세 행 수.',
        inputSchema: {
          excludedSymbols: z.array(z.string()).optional().describe('수집에서 뺄 종목 전체 목록 (생략=조회만)'),
        },
      },
      ({ excludedSymbols }) =>
        run(async (api) =>
          excludedSymbols
            ? this.unwrap(await api.post('/invest-diary/settings', { excludedSymbols }))
            : this.unwrap(await api.get('/invest-diary/settings')),
        ),
    );
  }
}
