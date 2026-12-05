import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ChildProcess, spawn } from 'child_process';
import { randomBytes, randomUUID } from 'crypto';
import { promises as fs, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, dirname, join, resolve, sep } from 'path';

export type JobKind = 'video' | 'audio';
export type JobStatus = 'queued' | 'running' | 'done' | 'error';

export interface YtdlJob {
  id: string;
  userId: number;
  kind: JobKind;
  status: JobStatus;
  /** 0~100 */
  progress: number;
  title?: string;
  fileName?: string;
  filePath?: string;
  size?: number;
  error?: string;
  createdAt: number;
  finishedAt?: number;
}

export interface YtdlInfo {
  title: string;
  duration: number | null;
  thumbnail: string | null;
  uploader: string | null;
  heights: number[];
  /** 받기 전 예상 용량(바이트). 정보가 없으면 null */
  sizes: { video: Record<number, number | null>; audio: number | null };
}

/** mp3(`--audio-quality 0` = VBR V0)의 평균 비트레이트(kbps) — 변환 결과라 원본 크기가 아니라 길이로 추정 */
const MP3_V0_KBPS = 245;

/** yt-dlp format 하나의 바이트 크기: 정확값 → 추정값 → 비트레이트×길이 순으로 시도 */
function formatBytes(f: any, duration: number | null): number | null {
  if (typeof f?.filesize === 'number' && f.filesize > 0) return f.filesize;
  if (typeof f?.filesize_approx === 'number' && f.filesize_approx > 0) return f.filesize_approx;
  if (typeof f?.tbr === 'number' && f.tbr > 0 && duration) return Math.round(((f.tbr * 1000) / 8) * duration);
  return null;
}

/** 해상도별 영상(+최적 오디오) 예상 용량과 mp3 예상 용량. 실제 파일은 병합·변환 때문에 ±10~20% 달라질 수 있다 */
export function estimateSizes(formats: any[], duration: number | null): YtdlInfo['sizes'] {
  const isVideo = (f: any) => f.vcodec && f.vcodec !== 'none' && typeof f.height === 'number';
  const isAudioOnly = (f: any) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none');

  // 오디오: m4a(mp4a) 우선, 그 안에서 비트레이트 높은 것
  const audios = formats.filter(isAudioOnly).sort((a, b) => {
    const am = String(a.acodec).startsWith('mp4a') ? 1 : 0;
    const bm = String(b.acodec).startsWith('mp4a') ? 1 : 0;
    return bm - am || (b.abr ?? 0) - (a.abr ?? 0);
  });
  const audioBytes = audios.length ? formatBytes(audios[0], duration) : null;

  const video: Record<number, number | null> = {};
  const heights = Array.from(new Set<number>(formats.filter(isVideo).map((f) => f.height as number)));
  for (const h of heights) {
    const cands = formats.filter((f) => isVideo(f) && f.height === h);
    // h264(avc1) 우선 — 실제 받기도 h264를 우선 고른다
    const pick =
      cands.filter((f) => String(f.vcodec).startsWith('avc1')).sort((a, b) => (b.tbr ?? 0) - (a.tbr ?? 0))[0] ??
      cands.sort((a, b) => (b.tbr ?? 0) - (a.tbr ?? 0))[0];
    const v = formatBytes(pick, duration);
    if (v == null) {
      video[h] = null;
      continue;
    }
    // 소리까지 들어 있는 포맷이면 오디오를 또 더하지 않는다
    const hasAudio = pick.acodec && pick.acodec !== 'none';
    video[h] = hasAudio ? v : v + (audioBytes ?? 0);
  }

  return {
    video,
    audio: duration ? Math.round(((MP3_V0_KBPS * 1000) / 8) * duration) : null,
  };
}

const ALLOWED_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);

const MAX_ACTIVE_JOBS = 2;
const MAX_DURATION_SEC = 3 * 60 * 60;
const JOB_TIMEOUT_MS = 30 * 60 * 1000;
const ORPHAN_AFTER_MS = JOB_TIMEOUT_MS + 5 * 60 * 1000;
const INFO_TIMEOUT_MS = 30 * 1000;
const FILE_TTL_MS = 60 * 60 * 1000;
const TICKET_TTL_MS = 60 * 1000;
const CLEAN_INTERVAL_MS = 10 * 60 * 1000;
const TICKET_DIR = '_tickets';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_RE = /^[0-9a-f]{48}$/;

/** URL이 유튜브 영상 주소인지 확인하고 정규화한 문자열을 돌려준다. 아니면 BadRequest */
export function normalizeYoutubeUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new BadRequestException('올바른 주소가 아니에요.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new BadRequestException('유튜브 주소만 받을 수 있어요.');
  }
  if (!ALLOWED_HOSTS.has(u.hostname.toLowerCase())) {
    throw new BadRequestException('유튜브 주소만 받을 수 있어요.');
  }
  return u.toString();
}

/** yt-dlp 인자를 만든다 (셸을 거치지 않고 배열로만 전달). URL은 `--` 뒤에 둬서 옵션으로 해석되지 않게 한다 */
export function buildDownloadArgs(opts: {
  url: string;
  kind: JobKind;
  height?: number;
  outDir: string;
  ffmpegDir: string;
}): string[] {
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--no-part',
    '--ffmpeg-location',
    opts.ffmpegDir,
    '--match-filters',
    `duration<=${MAX_DURATION_SEC}`,
    '-o',
    join(opts.outDir, '%(title).120B [%(id)s].%(ext)s'),
  ];
  if (opts.kind === 'audio') {
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else {
    const h = opts.height;
    const fmt = h ? `bv*[height<=${h}]+ba/b[height<=${h}]/bv*+ba/b` : 'bv*+ba/b';
    args.push('-f', fmt, '-S', 'vcodec:h264,res,acodec:m4a', '--merge-output-format', 'mp4');
  }
  args.push('--', opts.url);
  return args;
}

/**
 * holyseed-backend는 pm2 클러스터(프로세스 여러 개)라서 요청마다 다른 프로세스가 받는다.
 * 그래서 작업 상태와 다운로드 티켓은 메모리가 아니라 디스크(작업 폴더의 job.json, _tickets/)에 둔다.
 */
@Injectable()
export class YtdlService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(YtdlService.name);
  private readonly ytdlp = process.env.YTDLP_BIN || '/opt/homebrew/bin/yt-dlp';
  private readonly ffmpeg = process.env.FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg';
  readonly dir = resolve(process.env.YTDL_DIR || join(homedir(), 'ytdl-downloads'));

  /** 이 프로세스가 직접 돌리는 작업 (종료 시 정리용) */
  private procs = new Map<string, ChildProcess>();
  private local = new Map<string, YtdlJob>();
  private timer?: NodeJS.Timeout;

  async onModuleInit() {
    await fs.mkdir(join(this.dir, TICKET_DIR), { recursive: true });
    await this.cleanup();
    this.timer = setInterval(() => void this.cleanup(), CLEAN_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    for (const [id, p] of this.procs) {
      p.kill('SIGKILL');
      const job = this.local.get(id);
      if (job && (job.status === 'queued' || job.status === 'running')) {
        job.status = 'error';
        job.error = '서버가 재시작돼서 중단됐어요.';
        job.finishedAt = Date.now();
        try {
          writeFileSync(this.jobFile(id), JSON.stringify(job));
        } catch {
          /* 종료 중이라 무시 */
        }
      }
    }
  }

  async info(rawUrl: string): Promise<YtdlInfo> {
    const url = normalizeYoutubeUrl(rawUrl);
    const out = await this.runCapture(['-J', '--no-playlist', '--no-warnings', '--', url]);
    let j: any;
    try {
      j = JSON.parse(out);
    } catch {
      throw new BadRequestException('영상 정보를 읽지 못했어요.');
    }
    const heights = Array.from(
      new Set<number>(
        (j.formats ?? [])
          .filter((f: any) => f.vcodec && f.vcodec !== 'none' && typeof f.height === 'number')
          .map((f: any) => f.height as number),
      ),
    ).sort((a, b) => a - b);
    const duration = typeof j.duration === 'number' ? j.duration : null;
    return {
      title: String(j.title ?? ''),
      duration,
      thumbnail: typeof j.thumbnail === 'string' ? j.thumbnail : null,
      uploader: typeof j.uploader === 'string' ? j.uploader : null,
      heights,
      sizes: estimateSizes(j.formats ?? [], duration),
    };
  }

  async start(userId: number, rawUrl: string, kind: JobKind, height?: number): Promise<YtdlJob> {
    const url = normalizeYoutubeUrl(rawUrl);
    const now = Date.now();
    const active = (await this.listJobs()).filter(
      (j) => (j.status === 'queued' || j.status === 'running') && now - j.createdAt < ORPHAN_AFTER_MS,
    ).length;
    if (active >= MAX_ACTIVE_JOBS) {
      throw new BadRequestException('지금 받는 작업이 많아요. 끝난 뒤에 다시 시도해주세요.');
    }

    const id = randomUUID();
    const job: YtdlJob = { id, userId, kind, status: 'queued', progress: 0, createdAt: now };
    await fs.mkdir(join(this.dir, id), { recursive: true });
    await this.writeJob(job);
    this.local.set(id, job);
    void this.run(job, url, height);
    return job;
  }

  async status(userId: number, id: string): Promise<YtdlJob> {
    return this.own(userId, id);
  }

  async issueTicket(userId: number, id: string): Promise<string> {
    const job = await this.own(userId, id);
    if (job.status !== 'done') throw new BadRequestException('아직 받을 수 있는 상태가 아니에요.');
    const token = randomBytes(24).toString('hex');
    await fs.writeFile(this.ticketFile(token), JSON.stringify({ jobId: id, expires: Date.now() + TICKET_TTL_MS }));
    return token;
  }

  /** 티켓은 한 번만 쓸 수 있다 (파일 이름을 바꿔 선점하므로 프로세스가 달라도 한 번만 성공) */
  async redeemTicket(token: string): Promise<{ path: string; name: string }> {
    if (!TOKEN_RE.test(token)) throw new NotFoundException('링크가 만료됐어요.');
    const file = this.ticketFile(token);
    const claimed = `${file}.used`;
    try {
      await fs.rename(file, claimed);
    } catch {
      throw new NotFoundException('링크가 만료됐어요.');
    }
    let t: { jobId: string; expires: number };
    try {
      t = JSON.parse(await fs.readFile(claimed, 'utf8'));
    } finally {
      await fs.rm(claimed, { force: true });
    }
    if (!t || t.expires < Date.now()) throw new NotFoundException('링크가 만료됐어요.');
    const job = await this.readJob(t.jobId);
    if (!job?.filePath || !job.fileName) throw new NotFoundException('파일이 없어요.');
    if (!resolve(job.filePath).startsWith(this.dir + sep)) throw new NotFoundException('파일이 없어요.');
    return { path: job.filePath, name: job.fileName };
  }

  private jobFile(id: string) {
    return join(this.dir, id, 'job.json');
  }

  private ticketFile(token: string) {
    return join(this.dir, TICKET_DIR, token);
  }

  private async writeJob(job: YtdlJob) {
    const file = this.jobFile(job.id);
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(job));
    await fs.rename(tmp, file);
  }

  private async readJob(id: string): Promise<YtdlJob | null> {
    if (!UUID_RE.test(id)) return null;
    try {
      return JSON.parse(await fs.readFile(this.jobFile(id), 'utf8')) as YtdlJob;
    } catch {
      return null;
    }
  }

  private async listJobs(): Promise<YtdlJob[]> {
    const names = await fs.readdir(this.dir).catch(() => [] as string[]);
    const jobs = await Promise.all(names.filter((n) => UUID_RE.test(n)).map((n) => this.readJob(n)));
    return jobs.filter((j): j is YtdlJob => j !== null);
  }

  private async own(userId: number, id: string): Promise<YtdlJob> {
    const job = await this.readJob(id);
    if (!job || job.userId !== userId) throw new NotFoundException('작업을 찾을 수 없어요.');
    return job;
  }

  private async run(job: YtdlJob, url: string, height?: number) {
    const outDir = join(this.dir, job.id);
    let lastWrite = 0;
    try {
      job.status = 'running';
      await this.writeJob(job);
      const args = buildDownloadArgs({
        url,
        kind: job.kind,
        height,
        outDir,
        ffmpegDir: dirname(this.ffmpeg),
      });

      await new Promise<void>((resolveRun, rejectRun) => {
        const p = spawn(this.ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        this.procs.set(job.id, p);
        const timeout = setTimeout(() => p.kill('SIGKILL'), JOB_TIMEOUT_MS);
        let stderr = '';
        let buf = '';
        p.stdout.on('data', (d: Buffer) => {
          buf += d.toString();
          const lines = buf.split('\n');
          buf = lines.pop() ?? '';
          for (const line of lines) {
            const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
            if (!m) continue;
            const pct = Math.min(99, Math.round(parseFloat(m[1])));
            const now = Date.now();
            if (pct !== job.progress && now - lastWrite > 700) {
              job.progress = pct;
              lastWrite = now;
              void this.writeJob(job).catch(() => undefined);
            }
          }
        });
        p.stderr.on('data', (d: Buffer) => {
          stderr = (stderr + d.toString()).slice(-2000);
        });
        p.on('error', (e) => {
          clearTimeout(timeout);
          rejectRun(e);
        });
        p.on('close', (code) => {
          clearTimeout(timeout);
          this.procs.delete(job.id);
          if (code === 0) return resolveRun();
          rejectRun(new Error(stderr.trim().split('\n').pop() || `yt-dlp 종료 코드 ${code}`));
        });
      });

      const files = (await fs.readdir(outDir)).filter(
        (f) => f !== 'job.json' && !f.endsWith('.tmp') && !f.endsWith('.part') && !f.endsWith('.ytdl'),
      );
      if (files.length === 0) throw new Error('받은 파일을 찾지 못했어요. (길이·용량 제한을 넘었을 수 있어요)');
      let best = files[0];
      let bestSize = 0;
      for (const f of files) {
        const s = (await fs.stat(join(outDir, f))).size;
        if (s >= bestSize) {
          best = f;
          bestSize = s;
        }
      }
      job.fileName = basename(best);
      job.filePath = join(outDir, best);
      job.size = bestSize;
      job.title = best.replace(/ \[[^\]]+\]\.[^.]+$/, '');
      job.progress = 100;
      job.status = 'done';
    } catch (e) {
      job.status = 'error';
      job.error = e instanceof Error ? e.message : '받지 못했어요.';
      this.logger.warn(`ytdl 실패(${job.id}): ${job.error}`);
      for (const f of await fs.readdir(outDir).catch(() => [] as string[])) {
        if (f !== 'job.json') await fs.rm(join(outDir, f), { force: true, recursive: true }).catch(() => undefined);
      }
    } finally {
      job.finishedAt = Date.now();
      this.local.delete(job.id);
      await this.writeJob(job).catch(() => undefined);
    }
  }

  /** 끝난 지 FILE_TTL_MS 지난 작업, 멈춰버린 작업, 만료된 티켓, 기록 없는 폴더를 정리 (프로세스마다 돌아도 안전) */
  async cleanup(now = Date.now()) {
    const names = await fs.readdir(this.dir).catch(() => [] as string[]);
    for (const name of names) {
      if (name === TICKET_DIR || !UUID_RE.test(name)) continue;
      const job = await this.readJob(name);
      const dir = join(this.dir, name);
      let expired = false;
      if (job) {
        expired = job.finishedAt ? now - job.finishedAt > FILE_TTL_MS : now - job.createdAt > ORPHAN_AFTER_MS; // 돌리던 프로세스가 죽은 작업
      } else {
        const st = await fs.stat(dir).catch(() => null);
        expired = !!st && now - st.mtimeMs > FILE_TTL_MS;
      }
      if (expired) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    const ticketDir = join(this.dir, TICKET_DIR);
    for (const name of await fs.readdir(ticketDir).catch(() => [] as string[])) {
      const st = await fs.stat(join(ticketDir, name)).catch(() => null);
      if (st && now - st.mtimeMs > TICKET_TTL_MS * 5) await fs.rm(join(ticketDir, name), { force: true });
    }
  }

  private runCapture(args: string[]): Promise<string> {
    return new Promise((resolveRun, rejectRun) => {
      const p = spawn(this.ytdlp, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      const timeout = setTimeout(() => p.kill('SIGKILL'), INFO_TIMEOUT_MS);
      p.stdout.on('data', (d: Buffer) => {
        if (out.length < 20_000_000) out += d.toString();
      });
      p.stderr.on('data', (d: Buffer) => {
        err = (err + d.toString()).slice(-2000);
      });
      p.on('error', (e) => {
        clearTimeout(timeout);
        rejectRun(new BadRequestException(`yt-dlp를 실행하지 못했어요: ${e.message}`));
      });
      p.on('close', (code) => {
        clearTimeout(timeout);
        if (code === 0) return resolveRun(out);
        rejectRun(new BadRequestException(err.trim().split('\n').pop() || '영상 정보를 가져오지 못했어요.'));
      });
    });
  }
}
