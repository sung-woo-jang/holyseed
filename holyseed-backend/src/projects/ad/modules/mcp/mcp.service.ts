import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import axios, { AxiosInstance } from 'axios';
import { z } from 'zod';
import { AdUser } from '../users/entities/ad-user.entity';
import { McpToken } from './entities/mcp-token.entity';
import { InvestDiaryToolsMcpService } from './invest-diary-tools.service';
import { OwnerToolsMcpService } from './owner-tools.service';
import { SiteMemoToolsMcpService } from './site-memo-tools.service';

/**
 * 자산일기 API를 MCP 도구로 노출 (조회 + 입력, 수정·삭제 제외).
 * 도구는 요청 시 URL의 개인 토큰으로 식별된 계정의 내부 JWT로 자기 REST API를 호출한다
 * — 가드·검증·멤버십 로직을 그대로 재사용. 계정마다 다른 요청일 수 있어 캐싱하지 않는다.
 *
 * 근무일지/VR/지출내역 도구도 여기서 같이 노출한다 — 단, 토큰 소유자 이메일이
 * MCP_OWNER_EMAIL(소유자 계정)과 일치할 때만. AD는 가구 멤버 여러 명이 각자 자기
 * 토큰을 발급받을 수 있는 멀티테넌트 구조라서, 이 게이트가 없으면 다른 가구 멤버도
 * 소유자의 개인 근무일지·매매 데이터에 접근할 수 있게 되어버린다.
 */
@Injectable()
export class McpService {
  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    @InjectRepository(McpToken)
    private readonly tokenRepo: Repository<McpToken>,
    private readonly ownerTools: OwnerToolsMcpService,
    private readonly siteMemoTools: SiteMemoToolsMcpService,
    private readonly investDiaryTools: InvestDiaryToolsMcpService,
  ) {}

  /** 토큰 → 소유 계정 조회. 없으면 null (컨트롤러가 404 처리) */
  async resolveUserByToken(token: string): Promise<AdUser | null> {
    const row = await this.tokenRepo.findOne({ where: { token }, relations: ['user'] });
    if (!row) return null;
    this.tokenRepo.update(row.id, { lastUsedAt: new Date() }).catch(() => {});
    return row.user;
  }

  /** 해당 계정 명의로 내부 JWT 발급 + axios 클라이언트 */
  private getApi(user: AdUser): AxiosInstance {
    const token = this.jwtService.sign(
      { sub: user.id, email: user.email, aud: 'ad' },
      { secret: this.configService.get('jwt.secret'), expiresIn: '365d' },
    );

    const port = this.configService.get('app.port', 8000);
    return axios.create({
      baseURL: `http://127.0.0.1:${port}/api/ad`,
      timeout: 15000,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
  }

  private async getHouseholdId(api: AxiosInstance): Promise<number> {
    const { data } = await api.get('/households');
    const households = data?.data ?? data;
    if (!Array.isArray(households) || households.length === 0) {
      throw new Error('가구가 없습니다. 앱에서 먼저 가구를 만들어 주세요.');
    }
    return households[0].id;
  }

  /** SuccessResponse 언래핑 후 MCP 텍스트 결과로 */
  private ok(payload: unknown) {
    return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] };
  }

  private fail(e: unknown) {
    const msg = (e as any)?.response?.data?.message ?? (e instanceof Error ? e.message : '요청에 실패했습니다.');
    return { content: [{ type: 'text' as const, text: `오류: ${msg}` }], isError: true };
  }

  private async call<T>(user: AdUser, fn: (api: AxiosInstance, hid: number) => Promise<T>) {
    try {
      const api = this.getApi(user);
      const hid = await this.getHouseholdId(api);
      const result = await fn(api, hid);
      return this.ok(result);
    } catch (e) {
      return this.fail(e);
    }
  }

  private unwrap(res: { data: any }) {
    return res.data?.data ?? res.data;
  }

  /** 수정용 body: 넘기지 않은(undefined) 항목은 빼서 그대로 두게 한다 */
  private patch(fields: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  }

  private today(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** 요청마다 새 McpServer 생성 (stateless) */
  createServer(user: AdUser): McpServer {
    const server = new McpServer({ name: 'asset-diary', version: '1.0.0' });

    // zod 3.25 + strictNullChecks:false 조합에서 registerTool 제네릭 추론이
    // TS2589(무한 인스턴스화)로 터짐 → 타입 추론만 우회 (런타임 zod 검증은 유지)
    const registerTool = (name: string, config: unknown, handler: (args: any) => unknown) =>
      (server.registerTool as any)(name, config, handler);

    registerTool(
      'get_dashboard',
      {
        title: '대시보드 조회',
        description: '가구의 순자산, 자산군별 구성(도넛), 월별 순자산 시계열을 조회합니다.',
        inputSchema: {},
      },
      () => this.call(user, async (api, hid) => this.unwrap(await api.get(`/households/${hid}/dashboard`))),
    );

    registerTool(
      'list_assets',
      {
        title: '자산 목록',
        description:
          '가구의 자산 목록을 조회합니다. 각 자산의 최신/직전 스냅샷(평가액) 포함. 자산 id는 다른 도구 입력에 사용합니다.',
        inputSchema: {},
      },
      () => this.call(user, async (api, hid) => this.unwrap(await api.get(`/households/${hid}/assets`))),
    );

    registerTool(
      'create_asset',
      {
        title: '자산 생성',
        description:
          '새 자산(계좌/투자상품 등)을 생성합니다. initialValue를 함께 넘기면 생성 직후 첫 평가액 스냅샷도 같이 저장합니다.',
        inputSchema: {
          name: z.string().describe('자산명 (예: 네이버페이, Kbank)'),
          category: z.enum(['CASH', 'INVESTMENT', 'CRYPTO', 'REAL_ASSET', 'PENSION', 'DEBT']).describe('자산군'),
          isLiability: z.boolean().optional().describe('부채 여부 (기본 false)'),
          memo: z.string().optional().describe('메모'),
          initialValue: z.number().optional().describe('초기 평가액 (원) — 넘기면 첫 스냅샷도 같이 저장'),
          date: z.string().optional().describe('초기 스냅샷 기준일 YYYY-MM-DD, 생략 시 오늘'),
        },
      },
      ({ name, category, isLiability, memo, initialValue, date }) =>
        this.call(user, async (api, hid) => {
          const asset = this.unwrap(await api.post(`/households/${hid}/assets`, { name, category, isLiability, memo }));
          if (initialValue != null) {
            await api.post(`/assets/${asset.id}/snapshots`, { date: date ?? this.today(), value: initialValue });
          }
          return asset;
        }),
    );

    registerTool(
      'list_snapshots',
      {
        title: '자산 스냅샷 히스토리',
        description: '특정 자산의 평가액 스냅샷 히스토리를 조회합니다.',
        inputSchema: { assetId: z.number().describe('자산 id (list_assets로 확인)') },
      },
      ({ assetId }) => this.call(user, async (api) => this.unwrap(await api.get(`/assets/${assetId}/snapshots`))),
    );

    registerTool(
      'upsert_snapshot',
      {
        title: '스냅샷 입력',
        description: '자산의 평가액 스냅샷을 입력합니다. 같은 날짜에 다시 입력하면 덮어씁니다.',
        inputSchema: {
          assetId: z.number().describe('자산 id'),
          value: z.number().describe('평가액 (원)'),
          date: z.string().optional().describe('YYYY-MM-DD, 생략 시 오늘'),
        },
      },
      ({ assetId, value, date }) =>
        this.call(user, async (api) =>
          this.unwrap(await api.post(`/assets/${assetId}/snapshots`, { date: date ?? this.today(), value })),
        ),
    );

    registerTool(
      'batch_upsert_snapshots',
      {
        title: '스냅샷 일괄 입력',
        description: '여러 자산의 평가액 스냅샷을 한 번에 입력합니다.',
        inputSchema: {
          items: z
            .array(
              z.object({
                assetId: z.number().describe('자산 id'),
                value: z.number().describe('평가액 (원)'),
                date: z.string().optional().describe('YYYY-MM-DD, 생략 시 오늘'),
              }),
            )
            .describe('입력할 스냅샷 목록'),
        },
      },
      ({ items }) =>
        this.call(user, async (api, hid) =>
          this.unwrap(
            await api.post(`/households/${hid}/snapshots/batch`, {
              items: items.map((i) => ({ ...i, date: i.date ?? this.today() })),
            }),
          ),
        ),
    );

    registerTool(
      'list_transactions',
      {
        title: '거래 내역 조회',
        description: '가구의 거래(수입/지출) 내역을 기간·유형·카테고리로 조회합니다.',
        inputSchema: {
          from: z.string().optional().describe('시작일 YYYY-MM-DD'),
          to: z.string().optional().describe('종료일 YYYY-MM-DD'),
          type: z.enum(['INCOME', 'EXPENSE']).optional().describe('거래 유형'),
          categoryId: z.number().optional().describe('카테고리 id로 필터 (list_categories로 확인)'),
          categoryIds: z
            .array(z.number())
            .optional()
            .describe('카테고리 id 목록 — 대분류+소분류처럼 여러 카테고리를 한번에 조회할 때'),
          limit: z.number().optional().describe('최대 개수 (기본 50)'),
        },
      },
      ({ from, to, type, categoryId, categoryIds, limit }) =>
        this.call(user, async (api, hid) =>
          this.unwrap(
            await api.post(`/households/${hid}/transactions/search`, {
              from,
              to,
              type,
              categoryId,
              categoryIds,
              limit: limit ?? 50,
            }),
          ),
        ),
    );

    registerTool(
      'create_transaction',
      {
        title: '거래 추가',
        description: '수입 또는 지출 거래를 기록합니다. 카테고리는 list_categories로 id를 확인하세요.',
        inputSchema: {
          type: z.enum(['INCOME', 'EXPENSE']).describe('수입/지출'),
          amount: z.number().describe('금액 (원)'),
          date: z.string().optional().describe('YYYY-MM-DD, 생략 시 오늘'),
          title: z.string().optional().describe('제목 (예: 스타벅스, 주유 — 목록에 굵게 표시됨)'),
          memo: z
            .string()
            .optional()
            .describe(
              '메모/내역 — 마크다운 문법(굵게 **텍스트**, 목록 -, 링크 [](), 인용문 >)을 쓰면 앱 거래 상세화면에서 서식 있게 표시돼요.',
            ),
          categoryId: z
            .number()
            .optional()
            .describe('카테고리 id (list_categories로 확인). 대분류·소분류 아무 id나 가능 — 애매하면 대분류로.'),
          costType: z
            .enum(['FIXED', 'VARIABLE'])
            .optional()
            .describe('고정비/변동비 (지출에만 의미 있음, 생략하면 카테고리 기본값)'),
        },
      },
      ({ type, amount, date, title, memo, categoryId, costType }) =>
        this.call(user, async (api, hid) =>
          this.unwrap(
            await api.post(`/households/${hid}/transactions`, {
              date: date ?? this.today(),
              type,
              amount,
              title,
              memo,
              categoryId,
              costType,
            }),
          ),
        ),
    );

    registerTool(
      'list_recurring',
      {
        title: '정기 항목 목록',
        description: '매월 반복되는 정기 수입/지출 항목을 조회합니다.',
        inputSchema: {},
      },
      () => this.call(user, async (api, hid) => this.unwrap(await api.get(`/households/${hid}/recurring`))),
    );

    registerTool(
      'create_recurring',
      {
        title: '정기 항목 추가',
        description: '매월 같은 날 반복되는 정기 수입/지출을 등록합니다.',
        inputSchema: {
          title: z.string().describe('항목 이름 (예: 넷플릭스)'),
          type: z.enum(['INCOME', 'EXPENSE']).describe('수입/지출'),
          amount: z.number().describe('금액 (원)'),
          dayOfMonth: z.number().min(1).max(31).describe('매월 결제일'),
          categoryId: z
            .number()
            .optional()
            .describe('카테고리 id (list_categories로 확인). 대분류·소분류 아무거나 가능 — 애매하면 대분류로.'),
          endDate: z.string().optional().describe('종료일 YYYY-MM-DD'),
        },
      },
      ({ title, type, amount, dayOfMonth, categoryId, endDate }) =>
        this.call(user, async (api, hid) =>
          this.unwrap(
            await api.post(`/households/${hid}/recurring`, {
              title,
              type,
              amount,
              frequency: 'MONTHLY',
              dayOfMonth,
              startDate: this.today(),
              categoryId,
              endDate,
            }),
          ),
        ),
    );

    registerTool(
      'toggle_recurring',
      {
        title: '정기 항목 활성/중지',
        description: '정기 항목의 활성 상태를 토글합니다.',
        inputSchema: { recurringId: z.number().describe('정기 항목 id (list_recurring으로 확인)') },
      },
      ({ recurringId }) =>
        this.call(user, async (api) => this.unwrap(await api.post(`/recurring/${recurringId}/toggle`))),
    );

    registerTool(
      'list_categories',
      {
        title: '카테고리 목록',
        description:
          '거래 카테고리(수입/지출) 목록을 조회합니다. 대분류는 parentId가 없고, 소분류는 parentId에 소속된 대분류의 id가 들어있어요. create_transaction/create_recurring의 categoryId엔 대분류·소분류 id 아무거나 넣을 수 있고, 애매하면 대분류를 쓰면 됩니다.',
        inputSchema: {},
      },
      () => this.call(user, async (api, hid) => this.unwrap(await api.get(`/households/${hid}/categories`))),
    );

    registerTool(
      'create_category',
      {
        title: '카테고리 생성',
        description:
          '거래 카테고리(수입/지출)를 새로 만듭니다. parentId를 넘기면 그 카테고리의 소분류로 생성됩니다(소분류 아래에 또 소분류는 불가). ' +
          'defaultCostType(고정비/변동비)은 지출(EXPENSE) 카테고리에만 의미가 있고, 이 카테고리로 거래를 기록할 때 자동으로 채워지는 기본값이에요 — 거래 자체는 건별로 다르게 바꿀 수 있습니다.',
        inputSchema: {
          type: z.enum(['INCOME', 'EXPENSE']).describe('카테고리 종류'),
          name: z.string().describe('카테고리명 (예: 통신비)'),
          icon: z.string().optional().describe('아이콘 — 이모지 문자 그대로(예: 📱)'),
          color: z.string().optional().describe('색상 hex 코드 (예: #3182F6), 생략 가능'),
          parentId: z.number().optional().describe('상위 카테고리 id — 지정 시 그 카테고리의 소분류로 생성'),
          defaultCostType: z
            .enum(['FIXED', 'VARIABLE'])
            .optional()
            .describe('기본 분류(고정비/변동비) — EXPENSE 카테고리에서만 의미 있음'),
        },
      },
      ({ type, name, icon, color, parentId, defaultCostType }) =>
        this.call(user, async (api, hid) =>
          this.unwrap(
            await api.post(`/households/${hid}/categories`, { type, name, icon, color, parentId, defaultCostType }),
          ),
        ),
    );

    registerTool(
      'get_yearly_comparison',
      {
        title: '연간 비교',
        description:
          '연도별 순자산과 전년 말 대비 증감을 조회합니다 (올해는 오늘 기준). growthRate(%)가 증가율이며, 그해 처음 기록한 자산(newAssets, newAssetsKRW)은 증가가 아닌 신규 편입으로 보고 제외한 값입니다. change = growth + newAssetsKRW. contributions는 신규 편입을 뺀 자산군별 증감, staleAssets는 기준일보다 31일 넘게 오래된 기록으로 계산된 자산, flows는 가계부 수입·지출로 모은 돈(saved)과 나머지(other)입니다.',
        inputSchema: {},
      },
      () => this.call(user, async (api, hid) => this.unwrap(await api.get(`/households/${hid}/comparison/yearly`))),
    );

    // ── 조회 보강 ──
    registerTool(
      'get_cashflow',
      {
        title: '월별 현금흐름',
        description: '기간 안의 월별 수입·지출·순수입·저축률을 조회합니다.',
        inputSchema: {
          from: z.string().describe('시작일 YYYY-MM-DD'),
          to: z.string().describe('종료일 YYYY-MM-DD'),
        },
      },
      ({ from, to }) =>
        this.call(user, async (api, hid) => this.unwrap(await api.post(`/households/${hid}/cashflow`, { from, to }))),
    );

    registerTool(
      'get_net_worth_at',
      {
        title: '특정일 순자산',
        description: '기준 날짜 시점의 가구 총자산을 조회합니다 (자산별로 그 날짜까지의 최신 스냅샷을 합산).',
        inputSchema: { date: z.string().describe('기준일 YYYY-MM-DD') },
      },
      ({ date }) =>
        this.call(user, async (api, hid) => this.unwrap(await api.post(`/households/${hid}/net-worth-at`, { date }))),
    );

    registerTool(
      'get_net_worth_timeseries',
      {
        title: '순자산 시계열',
        description: '순자산 추이를 기간별로 조회합니다.',
        inputSchema: { range: z.enum(['1Y', '3Y', '5Y', 'ALL']).describe('조회 기간') },
      },
      ({ range }) =>
        this.call(user, async (api, hid) =>
          this.unwrap(await api.post(`/households/${hid}/dashboard/timeseries`, { range })),
        ),
    );

    registerTool(
      'get_transaction',
      {
        title: '거래 상세',
        description: '거래 한 건의 상세를 조회합니다. update_transaction 전에 현재 값을 확인할 때 쓰세요.',
        inputSchema: { transactionId: z.number().describe('거래 id (list_transactions로 확인)') },
      },
      ({ transactionId }) =>
        this.call(user, async (api) => this.unwrap(await api.get(`/transactions/${transactionId}`))),
    );

    // ── 수정 (삭제 도구는 의도적으로 제외) — 넘긴 항목만 바꾸고 나머지는 그대로 둔다 ──
    registerTool(
      'update_asset',
      {
        title: '자산 수정',
        description:
          '자산의 이름·자산군·메모·부채 여부를 수정합니다. 넘기지 않은 항목은 그대로 둡니다. 평가액은 upsert_snapshot으로 바꾸세요.',
        inputSchema: {
          assetId: z.number().describe('자산 id (list_assets로 확인)'),
          name: z.string().optional().describe('자산명'),
          category: z
            .enum(['CASH', 'INVESTMENT', 'CRYPTO', 'REAL_ASSET', 'PENSION', 'DEBT'])
            .optional()
            .describe('자산군'),
          isLiability: z.boolean().optional().describe('부채 여부'),
          memo: z.string().optional().describe('메모 (비우려면 빈 문자열)'),
        },
      },
      ({ assetId, ...fields }) =>
        this.call(user, async (api) => this.unwrap(await api.post(`/assets/${assetId}/update`, this.patch(fields)))),
    );

    registerTool(
      'update_transaction',
      {
        title: '거래 수정',
        description:
          '거래의 날짜·금액·제목·메모·카테고리·고정/변동 분류를 수정합니다. 넘기지 않은 항목은 그대로 둡니다.',
        inputSchema: {
          transactionId: z.number().describe('거래 id (list_transactions로 확인)'),
          date: z.string().optional().describe('YYYY-MM-DD'),
          type: z.enum(['INCOME', 'EXPENSE']).optional().describe('수입/지출'),
          amount: z.number().optional().describe('금액 (원)'),
          title: z.string().optional().describe('제목'),
          memo: z.string().optional().describe('메모 (마크다운 가능, 비우려면 빈 문자열)'),
          categoryId: z.number().optional().describe('카테고리 id (list_categories로 확인)'),
          costType: z.enum(['FIXED', 'VARIABLE']).optional().describe('고정비/변동비 (지출에만 의미 있음)'),
        },
      },
      ({ transactionId, ...fields }) =>
        this.call(user, async (api) =>
          this.unwrap(await api.post(`/transactions/${transactionId}/update`, this.patch(fields))),
        ),
    );

    registerTool(
      'update_recurring',
      {
        title: '정기 항목 수정',
        description:
          '정기 수입/지출의 이름·금액·결제일·카테고리·종료일을 수정합니다. 넘기지 않은 항목은 그대로 둡니다. 활성/중지는 toggle_recurring.',
        inputSchema: {
          recurringId: z.number().describe('정기 항목 id (list_recurring으로 확인)'),
          title: z.string().optional().describe('항목 이름'),
          type: z.enum(['INCOME', 'EXPENSE']).optional().describe('수입/지출'),
          amount: z.number().optional().describe('금액 (원)'),
          dayOfMonth: z.number().min(1).max(31).optional().describe('매월 결제일'),
          categoryId: z.number().optional().describe('카테고리 id (list_categories로 확인)'),
          endDate: z.string().optional().describe('종료일 YYYY-MM-DD'),
        },
      },
      ({ recurringId, ...fields }) =>
        this.call(user, async (api) =>
          this.unwrap(await api.post(`/recurring/${recurringId}/update`, this.patch(fields))),
        ),
    );

    registerTool(
      'update_category',
      {
        title: '카테고리 수정',
        description:
          '거래 카테고리의 이름·아이콘·색상·상위 카테고리·기본 고정/변동 분류를 수정합니다. 넘기지 않은 항목은 그대로 둡니다.',
        inputSchema: {
          categoryId: z.number().describe('카테고리 id (list_categories로 확인)'),
          name: z.string().optional().describe('카테고리명'),
          icon: z.string().optional().describe('아이콘 — 이모지 문자 그대로'),
          color: z.string().optional().describe('색상 hex 코드 (예: #3182F6)'),
          parentId: z.number().optional().describe('상위 카테고리 id'),
          defaultCostType: z
            .enum(['FIXED', 'VARIABLE'])
            .optional()
            .describe('기본 분류 — EXPENSE 카테고리에서만 의미 있음'),
        },
      },
      ({ categoryId, ...fields }) =>
        this.call(user, async (api) =>
          this.unwrap(await api.post(`/categories/${categoryId}/update`, this.patch(fields))),
        ),
    );

    // 현장 자재 메모는 계정별 데이터라 소유자 게이트 없이 모든 토큰에 노출 (REST가 본인 데이터만 반환)
    this.siteMemoTools.registerTools(server, () => this.getApi(user));

    // 소유자 계정일 때만 근무일지/VR/지출내역 도구도 같이 노출
    const ownerEmail = (this.configService.get('MCP_OWNER_EMAIL') || '').toLowerCase();
    if (ownerEmail && user.email.toLowerCase() === ownerEmail) {
      this.ownerTools.registerTools(server, () => this.getApi(user));
      this.investDiaryTools.registerTools(server, () => this.getApi(user));
    }

    return server;
  }
}
