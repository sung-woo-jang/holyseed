import { McpService } from './mcp.service';

describe('McpService 도구 등록', () => {
  const noop = { registerTools: jest.fn() };
  const config = { get: (k: string, d?: unknown) => (k === 'jwt.secret' ? 'x' : d) } as any;
  const service = new McpService(config, {} as any, {} as any, noop as any, noop as any);
  const names = Object.keys((service.createServer({ id: 1, email: 'a@b.c' } as any) as any)._registeredTools);

  it.each([
    'update_asset',
    'update_transaction',
    'update_recurring',
    'update_category',
    'get_cashflow',
    'get_net_worth_at',
    'get_net_worth_timeseries',
    'get_transaction',
  ])('%s 등록됨', (n) => {
    expect(names).toContain(n);
  });

  it('삭제 도구는 의도적으로 없다', () => {
    expect(names.filter((n) => /delete|remove/.test(n))).toEqual([]);
  });

  it('수정 body는 넘기지 않은 항목을 뺀다', () => {
    expect((service as any).patch({ a: 1, b: undefined, c: '' })).toEqual({ a: 1, c: '' });
  });
});
