import { BadRequestException, NotFoundException } from '@nestjs/common';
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

describe('YtdlService 티켓', () => {
  const service = new YtdlService();
  const jobs = (service as any).jobs as Map<string, any>;

  it('완료 전에는 티켓 발급 불가, 다른 사용자는 작업이 안 보임', () => {
    jobs.set('j1', { id: 'j1', userId: 1, kind: 'audio', status: 'running', progress: 10, createdAt: Date.now() });
    expect(() => service.issueTicket(1, 'j1')).toThrow(BadRequestException);
    expect(() => service.status(2, 'j1')).toThrow(NotFoundException);
  });

  it('티켓은 한 번만 쓸 수 있고 만료되면 거부', () => {
    jobs.set('j2', {
      id: 'j2',
      userId: 1,
      kind: 'audio',
      status: 'done',
      progress: 100,
      createdAt: Date.now(),
      fileName: 'a.mp3',
      filePath: `${service.dir}/j2/a.mp3`,
    });
    const t = service.issueTicket(1, 'j2');
    expect(service.redeemTicket(t).name).toBe('a.mp3');
    expect(() => service.redeemTicket(t)).toThrow(NotFoundException);

    const t2 = service.issueTicket(1, 'j2');
    (service as any).tickets.get(t2).expires = Date.now() - 1;
    expect(() => service.redeemTicket(t2)).toThrow(NotFoundException);
  });

  it('저장 폴더 밖 경로는 거부', () => {
    jobs.set('j3', {
      id: 'j3',
      userId: 1,
      kind: 'audio',
      status: 'done',
      progress: 100,
      createdAt: Date.now(),
      fileName: 'passwd',
      filePath: '/etc/passwd',
    });
    const t = service.issueTicket(1, 'j3');
    expect(() => service.redeemTicket(t)).toThrow(NotFoundException);
  });
});
