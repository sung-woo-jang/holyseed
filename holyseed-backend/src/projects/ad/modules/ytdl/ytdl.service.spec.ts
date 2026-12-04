import { BadRequestException, NotFoundException } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as os from 'os';
import { join } from 'path';
import { buildDownloadArgs, normalizeYoutubeUrl, YtdlService } from './ytdl.service';

describe('normalizeYoutubeUrl', () => {
  it.each([
    'https://www.youtube.com/watch?v=abc123',
    'https://youtu.be/abc123',
    'https://m.youtube.com/watch?v=abc123',
    'https://music.youtube.com/watch?v=abc123',
  ])('허용: %s', (u) => {
    expect(normalizeYoutubeUrl(u)).toContain('abc123');
  });

  it.each([
    'https://evil.com/watch?v=abc',
    'https://youtube.com.evil.com/watch?v=abc',
    'file:///etc/passwd',
    'javascript:alert(1)',
    '--exec=rm -rf /',
    'not a url',
  ])('거부: %s', (u) => {
    expect(() => normalizeYoutubeUrl(u)).toThrow(BadRequestException);
  });
});

describe('buildDownloadArgs', () => {
  const base = { url: 'https://youtu.be/abc', outDir: '/tmp/x', ffmpegDir: '/opt/homebrew/bin' };

  it('URL은 항상 마지막이고 -- 뒤에 온다', () => {
    const a = buildDownloadArgs({ ...base, kind: 'video' });
    expect(a.slice(-2)).toEqual(['--', 'https://youtu.be/abc']);
    expect(a).toContain('--no-playlist');
  });

  it('영상: 해상도 상한과 mp4 병합', () => {
    const a = buildDownloadArgs({ ...base, kind: 'video', height: 720 });
    expect(a[a.indexOf('-f') + 1]).toContain('height<=720');
    expect(a).toContain('--merge-output-format');
  });

  it('음원: mp3 추출', () => {
    const a = buildDownloadArgs({ ...base, kind: 'audio' });
    expect(a).toEqual(expect.arrayContaining(['-x', '--audio-format', 'mp3']));
    expect(a).not.toContain('--merge-output-format');
  });
});

describe('YtdlService 상태·티켓 (클러스터: 서비스 2개가 같은 폴더를 공유)', () => {
  let tmp: string;
  let a: YtdlService;
  let b: YtdlService;
  const ID = '11111111-1111-4111-8111-111111111111';

  beforeEach(async () => {
    tmp = await fs.mkdtemp(join(os.tmpdir(), 'ytdl-spec-'));
    process.env.YTDL_DIR = tmp;
    a = new YtdlService();
    b = new YtdlService();
    await a.onModuleInit();
    await fs.mkdir(join(tmp, ID), { recursive: true });
  });

  afterEach(async () => {
    a.onModuleDestroy();
    b.onModuleDestroy();
    delete process.env.YTDL_DIR;
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const put = (over: Record<string, unknown> = {}) =>
    (a as any).writeJob({
      id: ID,
      userId: 1,
      kind: 'audio',
      status: 'done',
      progress: 100,
      createdAt: Date.now(),
      finishedAt: Date.now(),
      fileName: 'a.mp3',
      filePath: join(tmp, ID, 'a.mp3'),
      ...over,
    });

  it('한 프로세스가 만든 작업을 다른 프로세스가 조회할 수 있다', async () => {
    await put({ status: 'running', progress: 40 });
    expect((await b.status(1, ID)).progress).toBe(40);
  });

  it('다른 사용자·형식이 틀린 id는 찾을 수 없다', async () => {
    await put();
    await expect(b.status(2, ID)).rejects.toThrow(NotFoundException);
    await expect(b.status(1, '../../etc')).rejects.toThrow(NotFoundException);
  });

  it('완료 전에는 티켓 발급 불가', async () => {
    await put({ status: 'running' });
    await expect(a.issueTicket(1, ID)).rejects.toThrow(BadRequestException);
  });

  it('티켓은 다른 프로세스에서도 유효하고 한 번만 쓸 수 있다', async () => {
    await put();
    const t = await a.issueTicket(1, ID);
    expect((await b.redeemTicket(t)).name).toBe('a.mp3');
    await expect(a.redeemTicket(t)).rejects.toThrow(NotFoundException);
  });

  it('만료된 티켓과 형식이 틀린 티켓은 거부', async () => {
    await put();
    const t = await a.issueTicket(1, ID);
    await fs.writeFile(join(tmp, '_tickets', t), JSON.stringify({ jobId: ID, expires: Date.now() - 1 }));
    await expect(b.redeemTicket(t)).rejects.toThrow(NotFoundException);
    await expect(b.redeemTicket('../../x')).rejects.toThrow(NotFoundException);
  });

  it('저장 폴더 밖 경로는 거부', async () => {
    await put({ filePath: '/etc/passwd' });
    const t = await a.issueTicket(1, ID);
    await expect(b.redeemTicket(t)).rejects.toThrow(NotFoundException);
  });

  it('끝난 지 오래된 작업과 멈춘 작업은 정리된다', async () => {
    await put({ finishedAt: Date.now() - 2 * 60 * 60 * 1000 });
    await a.cleanup();
    await expect(fs.stat(join(tmp, ID))).rejects.toThrow();

    await fs.mkdir(join(tmp, ID), { recursive: true });
    await put({ status: 'running', finishedAt: undefined, createdAt: Date.now() - 60 * 60 * 1000 });
    await a.cleanup();
    await expect(fs.stat(join(tmp, ID))).rejects.toThrow();
  });
});
