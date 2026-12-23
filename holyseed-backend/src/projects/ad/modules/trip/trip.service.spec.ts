import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { tripRules, type TripOp, type TripState } from './trip-state';
import { sortBySaved, TripService } from './trip.service';

const DAYS = [
  { iso: '2030-01-01', d: '1/1', w: '화' },
  { iso: '2030-01-02', d: '1/2', w: '수', lock: [2, 3] },
];
const EMPTY: TripState = { plan: {}, mine: { fav: [], done: [], memo: {}, slot: {} }, events: [] };
const ev = { id: 'a', day: 0, time: '09:00', title: '출발', note: '' };
const link = (code: string) => `https://example.com/someone/reel/${code}/`;

describe('tripRules', () => {
  const { apply, clean, validOp } = tripRules(DAYS, [1, 2, 3]);
  const run = (...ops: TripOp[]) => ops.reduce(apply, EMPTY);

  it('배치하고 옮기고 뺀다', () => {
    const s = run({ t: 'place', slot: '0-0', no: 1 }, { t: 'place', slot: '0-0', no: 2 });
    expect(s.plan['0-0']).toEqual([1, 2]);
    const moved = apply(s, { t: 'place', slot: '0-1', no: 1, from: '0-0' });
    expect(moved.plan).toEqual({ '0-0': [2], '0-1': [1] });
    expect(apply(moved, { t: 'unplace', slot: '0-1', no: 1 }).plan['0-1']).toEqual([]);
    expect(apply(moved, { t: 'clear' }).plan).toEqual({});
  });

  it('찜·메모·일정을 바꾸고, 빈 메모는 지운다', () => {
    const s = run(
      { t: 'fav', no: 1, on: true },
      { t: 'memo', no: 1, text: '메모' },
      { t: 'slotMemo', slot: '1-0', text: '준비물' },
      { t: 'event', ev },
      { t: 'event', ev: { ...ev, title: '고침' } },
    );
    expect(s.mine).toEqual({ fav: [1], done: [], memo: { '1': '메모' }, slot: { '1-0': '준비물' } });
    expect(s.events).toEqual([{ ...ev, title: '고침' }]);
    expect(apply(s, { t: 'memo', no: 1, text: ' ' }).mine.memo).toEqual({});
    expect(apply(s, { t: 'unevent', id: 'a' }).events).toEqual([]);
  });

  it.each([
    { t: 'place', slot: '1-2', no: 1 }, // 잠긴 칸
    { t: 'place', slot: '2-0', no: 1 }, // 없는 날짜
    { t: 'place', slot: '00-0', no: 1 },
    { t: 'place', slot: '0-0', no: 9 }, // 없는 항목
    { t: 'fav', no: 1 },
    { t: 'memo', no: 1, text: 'x'.repeat(501) },
    { t: 'event', ev: { ...ev, time: '25:00' } },
    { t: 'event', ev: { ...ev, title: ' ' } },
    { t: 'nope' },
    null,
  ])('잘못된 변경은 거부한다: %j', (op) => expect(validOp(op)).toBe(false));

  it('불러오기는 맞는 값만 남기고, 일정이 없는 백업이면 지금 일정을 지킨다', () => {
    const s = { ...EMPTY, events: [ev] };
    const state = { plan: { '0-0': [1, 1, 9], '1-3': [2] }, mine: { fav: [2, 'x'], memo: { 1: 'a', 9: 'b' } } };
    expect(apply(s, { t: 'restore', state })).toEqual({
      plan: { '0-0': [1] },
      mine: { fav: [2], done: [], memo: { '1': 'a' }, slot: {} },
      events: [ev],
    });
    expect(clean({ events: [] }, [ev]).events).toEqual([]);
  });
});

describe('sortBySaved', () => {
  it('최근 저장순, 같은 게시물은 번호순, 순서에 없는 것은 맨 뒤', () => {
    const items = [
      { no: 1, links: [link('old')] },
      { no: 2, links: [link('none')] },
      { no: 4, links: [link('new')] },
      { no: 3, links: [link('old'), link('new')] },
      { no: 5, links: [] },
    ];
    expect(sortBySaved(items, ['new', 'old']).map((i) => i.no)).toEqual([3, 4, 1, 2, 5]);
  });
});

describe('TripService', () => {
  let dir: string;
  let service: TripService;
  const saved = { dir: process.env.TRIP_DIR, secret: process.env.JWT_SECRET };
  const write = (name: string, v: unknown) => fs.writeFile(join(dir, name), JSON.stringify(v));

  beforeEach(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'trip-'));
    process.env.TRIP_DIR = dir;
    process.env.JWT_SECRET = 'test-secret';
    await write('trip.json', { title: '여행', days: DAYS });
    await write('items.json', [{ no: 1, links: [link('a')], videos: ['v.mp4'], pics: ['../../secret.jpg'] }]);
    await fs.mkdir(join(dir, 'videos'));
    await fs.writeFile(join(dir, 'videos', 'v.mp4'), 'video');
    const row = { data: EMPTY };
    service = new TripService({ findOneBy: async () => row, existsBy: async () => true } as any);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
    for (const [k, v] of [
      ['TRIP_DIR', saved.dir],
      ['JWT_SECRET', saved.secret],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('파일이 바뀌면 다시 읽는다', async () => {
    expect((await service.get()).items).toHaveLength(1);
    await write('items.json', [
      { no: 1, links: [], videos: [], pics: [] },
      { no: 2, links: [], videos: [], pics: [] },
    ]);
    expect((await service.get()).items).toHaveLength(2);
  });

  it('항목 번호로만 파일을 찾고 폴더 밖은 열지 않는다', async () => {
    const token = service.issueToken();
    expect(await service.mediaFile(token, 1, 'video', 0)).toBe(join(dir, 'videos', 'v.mp4'));
    await expect(service.mediaFile(token, 1, 'photo', 0)).rejects.toThrow(NotFoundException);
    await expect(service.mediaFile(token, 1, 'video', 1)).rejects.toThrow(NotFoundException);
    await expect(service.mediaFile(token, 9, 'thumb', 0)).rejects.toThrow(NotFoundException);
  });

  it('만료되거나 고친 토큰은 거부한다', () => {
    const now = Date.now();
    const token = service.issueToken(now);
    expect(() => service.checkToken(token, now + 23 * 3_600_000)).not.toThrow();
    expect(() => service.checkToken(token, now + 49 * 3_600_000)).toThrow(ForbiddenException);
    const [exp, sig] = token.split('.');
    for (const bad of [`${Number(exp) + 1}.${sig}`, `${exp}.`, `${exp}`, '', `NaN.${sig}`]) {
      expect(() => service.checkToken(bad, now)).toThrow(ForbiddenException);
    }
  });

  it('배열이 아니거나 잘못된 변경이 섞이면 아무것도 저장하지 않는다', async () => {
    await expect(service.applyOps('x')).rejects.toThrow(BadRequestException);
    await expect(service.applyOps([{ t: 'clear' }, { t: 'nope' }])).rejects.toThrow(BadRequestException);
  });
});
