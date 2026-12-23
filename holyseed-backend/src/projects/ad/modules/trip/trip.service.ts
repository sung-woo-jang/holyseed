import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, timingSafeEqual } from 'crypto';
import { existsSync, promises as fs, realpathSync } from 'fs';
import { homedir } from 'os';
import { basename, join, resolve } from 'path';
import { Repository } from 'typeorm';
import { TripStateEntity } from './entities/trip-state.entity';
import { tripRules, type TripDay, type TripState } from './trip-state';

export interface TripItem {
  no: number;
  links: string[];
  videos: string[];
  pics: string[];
  [key: string]: unknown;
}

export interface TripInfo {
  title: string;
  days: TripDay[];
  [key: string]: unknown;
}

const DAY_MS = 86_400_000;
const MAX_OPS = 1000;

/** 게시물 주소에서 코드만 뽑는다 (/reel/<코드>/, /p/<코드>/) */
const postCode = (link: string) => /\/(?:reels?|p|tv)\/([\w-]+)/.exec(link)?.[1];

/** 저장순(order 앞쪽이 최근)으로 정렬. 링크가 여러 개면 가장 최근 것, 같은 게시물이면 번호순 */
export function sortBySaved<T extends { no: number; links: string[] }>(items: T[], order: string[]): T[] {
  const at = new Map(order.map((code, i) => [code, i]));
  const rank = new Map(
    items.map((i) => [i.no, Math.min(...i.links.map((l) => at.get(postCode(l) ?? '') ?? Infinity))]),
  );
  return [...items].sort((a, b) => {
    const x = rank.get(a.no)!;
    const y = rank.get(b.no)!;
    return x === y ? a.no - b.no : x - y;
  });
}

/**
 * 여행 일정표. 여행 내용(날짜·숙소·항목·사진·영상)은 개인 정보라 저장소에 넣지 않고 TRIP_DIR에서 읽는다.
 * 기본 경로 ~/trip-planner/current 는 지금 여행 폴더를 가리키는 링크다(바꾸면 서버를 다시 켠다).
 *   trip.json, items.json, order.json(선택), initial.json(선택, DB에 줄이 없을 때 한 번), thumbs/, photos/, videos/
 */
@Injectable()
export class TripService {
  private readonly dir = resolve(process.env.TRIP_DIR || join(homedir(), 'trip-planner', 'current'));
  private readonly key = basename(existsSync(this.dir) ? realpathSync(this.dir) : this.dir);
  private readonly cache = new Map<string, { stamp: string; value: unknown }>();

  constructor(@InjectRepository(TripStateEntity) private readonly states: Repository<TripStateEntity>) {}

  async get() {
    const { trip, items, rules } = await this.load();
    const row = (await this.states.findOneBy({ key: this.key })) ?? (await this.create(rules));
    return { trip, items, state: rules.clean(row.data), mediaToken: this.issueToken() };
  }

  async applyOps(ops: unknown): Promise<TripState> {
    const { rules } = await this.load();
    if (!Array.isArray(ops) || ops.length > MAX_OPS || !ops.every(rules.validOp)) {
      throw new BadRequestException('저장할 수 없는 변경이에요.');
    }
    if (!(await this.states.existsBy({ key: this.key }))) await this.create(rules);
    // 백엔드가 여러 프로세스로 돌아서 줄을 잠그고 적용한다
    return this.states.manager.transaction(async (em) => {
      const row = await em.findOneOrFail(TripStateEntity, {
        where: { key: this.key },
        lock: { mode: 'pessimistic_write' },
      });
      row.data = ops.reduce(rules.apply, rules.clean(row.data));
      await em.save(row);
      return row.data;
    });
  }

  /** 토큰을 확인하고 실제 파일 경로를 돌려준다. 파일 이름은 주소로 받지 않고 항목 번호로만 찾는다. */
  async mediaFile(token: string, no: number, kind: string, index: number): Promise<string> {
    this.checkToken(token);
    const { items } = await this.load();
    const item = items.find((i) => i.no === no);
    let file: string | undefined;
    if (item && kind === 'thumb') file = join('thumbs', `${String(no).padStart(2, '0')}.jpg`);
    else if (kind === 'video' && item?.videos[index]) file = join('videos', basename(item.videos[index]));
    else if (kind === 'photo' && item?.pics[index]) file = join('photos', basename(item.pics[index]));
    const path = file && join(this.dir, file);
    if (!path || !(await fs.stat(path).catch(() => null))?.isFile()) throw new NotFoundException('파일이 없어요.');
    return path;
  }

  /** <img>·<video>는 로그인 헤더를 못 보내서 쓰는 서명. 하루 단위로 같은 값이라 브라우저 캐시가 유지된다(24~48시간 유효). */
  issueToken(now = Date.now()): string {
    const exp = (Math.floor(now / DAY_MS) + 2) * DAY_MS;
    return `${exp}.${this.sign(exp)}`;
  }

  checkToken(token: string, now = Date.now()): void {
    const [exp, sig = ''] = token.split('.');
    const want = Buffer.from(this.sign(Number(exp)));
    const got = Buffer.from(sig);
    if (!(Number(exp) > now) || want.length !== got.length || !timingSafeEqual(want, got)) {
      throw new ForbiddenException('다시 불러와 주세요.');
    }
  }

  private sign(exp: number): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new ForbiddenException('서버 설정이 없어요.');
    return createHmac('sha256', secret).update(`trip-media:${this.key}:${exp}`).digest('base64url');
  }

  private async create(rules: ReturnType<typeof tripRules>): Promise<TripStateEntity> {
    const initial = await this.readJson<unknown>('initial.json', {});
    await this.states
      .createQueryBuilder()
      .insert()
      .values({ key: this.key, data: rules.clean(initial) })
      .orIgnore()
      .execute();
    return this.states.findOneByOrFail({ key: this.key });
  }

  private async load() {
    const [trip, items, order] = await Promise.all([
      this.readJson<TripInfo>('trip.json'),
      this.readJson<TripItem[]>('items.json'),
      this.readJson<string[]>('order.json', []),
    ]);
    return {
      trip,
      items: sortBySaved(items, order),
      rules: tripRules(
        trip.days,
        items.map((i) => i.no),
      ),
    };
  }

  /** 파일이 바뀌었을 때만 다시 읽는다. 그래서 항목을 추가해도 서버를 다시 켤 필요가 없다. */
  private async readJson<T>(name: string, fallback?: T): Promise<T> {
    const path = join(this.dir, name);
    const st = await fs.stat(path).catch(() => null);
    if (!st) {
      if (fallback !== undefined) return fallback;
      throw new NotFoundException('여행 데이터가 없어요.');
    }
    const stamp = `${st.ino}:${st.mtimeMs}:${st.size}`;
    const hit = this.cache.get(name);
    if (hit?.stamp === stamp) return hit.value as T;
    const value = JSON.parse(await fs.readFile(path, 'utf8')) as T;
    this.cache.set(name, { stamp, value });
    return value;
  }
}
