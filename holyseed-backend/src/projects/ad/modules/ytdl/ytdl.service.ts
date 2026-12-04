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
import { promises as fs } from 'fs';
import { homedir } from 'os';
import { basename, join, resolve, sep } from 'path';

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
}

const ALLOWED_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);

const MAX_ACTIVE_JOBS = 2;
const MAX_DURATION_SEC = 3 * 60 * 60;
const MAX_FILESIZE = '2G';
const JOB_TIMEOUT_MS = 30 * 60 * 1000;
const INFO_TIMEOUT_MS = 30 * 1000;
const FILE_TTL_MS = 60 * 60 * 1000;
const TICKET_TTL_MS = 60 * 1000;
const CLEAN_INTERVAL_MS = 10 * 60 * 1000;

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
    '--max-filesize',
    MAX_FILESIZE,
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

@Injectable()
export class YtdlService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(YtdlService.name);
  private readonly ytdlp = process.env.YTDLP_BIN || '/opt/homebrew/bin/yt-dlp';
  private readonly ffmpeg = process.env.FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg';
  readonly dir = resolve(process.env.YTDL_DIR || join(homedir(), 'ytdl-downloads'));

  private jobs = new Map<string, YtdlJob>();
  private procs = new Map<string, ChildProcess>();
  private tickets = new Map<string, { jobId: string; expires: number }>();
  private timer?: NodeJS.Timeout;

  async onModuleInit() {
    await fs.mkdir(this.dir, { recursive: true });
    // 재시작 전에 남은 파일은 작업 기록이 없으니 모두 정리
    for (const name of await fs.readdir(this.dir)) {
      await fs.rm(join(this.dir, name), { recursive: true, force: true });
    }
    this.timer = setInterval(() => void this.cleanup(), CLEAN_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    for (const p of this.procs.values()) p.kill('SIGKILL');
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
    return {
      title: String(j.title ?? ''),
      duration: typeof j.duration === 'number' ? j.duration : null,
      thumbnail: typeof j.thumbnail === 'string' ? j.thumbnail : null,
      uploader: typeof j.uploader === 'string' ? j.uploader : null,
      heights,
    };
  }

  start(userId: number, rawUrl: string, kind: JobKind, height?: number): YtdlJob {
    const url = normalizeYoutubeUrl(rawUrl);
    const active = [...this.jobs.values()].filter((j) => j.status === 'queued' || j.status === 'running').length;
    if (active >= MAX_ACTIVE_JOBS) {
      throw new BadRequestException('지금 받는 작업이 많아요. 끝난 뒤에 다시 시도해주세요.');
    }

    const id = randomUUID();
    const job: YtdlJob = { id, userId, kind, status: 'queued', progress: 0, createdAt: Date.now() };
    this.jobs.set(id, job);
    void this.run(job, url, height);
    return job;
  }

  status(userId: number, id: string): YtdlJob {
    return this.own(userId, id);
  }

  issueTicket(userId: number, id: string): string {
    const job = this.own(userId, id);
    if (job.status !== 'done') throw new BadRequestException('아직 받을 수 있는 상태가 아니에요.');
    const token = randomBytes(24).toString('hex');
    this.tickets.set(token, { jobId: id, expires: Date.now() + TICKET_TTL_MS });
    return token;
  }

  /** 티켓은 한 번만 쓸 수 있다 */
  redeemTicket(token: string): { path: string; name: string } {
    const t = this.tickets.get(token);
    this.tickets.delete(token);
    if (!t || t.expires < Date.now()) throw new NotFoundException('링크가 만료됐어요.');
    const job = this.jobs.get(t.jobId);
    if (!job?.filePath || !job.fileName) throw new NotFoundException('파일이 없어요.');
    const root = this.dir + sep;
    if (!resolve(job.filePath).startsWith(root)) throw new NotFoundException('파일이 없어요.');
    return { path: job.filePath, name: job.fileName };
  }

  private own(userId: number, id: string): YtdlJob {
    const job = this.jobs.get(id);
    if (!job || job.userId !== userId) throw new NotFoundException('작업을 찾을 수 없어요.');
    return job;
  }

  private async run(job: YtdlJob, url: string, height?: number) {
    const outDir = join(this.dir, job.id);
    try {
      await fs.mkdir(outDir, { recursive: true });
      job.status = 'running';
      const args = buildDownloadArgs({
        url,
        kind: job.kind,
        height,
        outDir,
        ffmpegDir: join(this.ffmpeg, '..'),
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
            if (m) job.progress = Math.min(99, Math.round(parseFloat(m[1])));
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

      const files = (await fs.readdir(outDir)).filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl'));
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
      await fs.rm(outDir, { recursive: true, force: true }).catch(() => undefined);
    } finally {
      job.finishedAt = Date.now();
    }
  }

  /** 완료·실패한 지 FILE_TTL_MS 지난 작업과 만료된 티켓을 정리 */
  async cleanup(now = Date.now()) {
    for (const [id, job] of this.jobs) {
      if (job.finishedAt && now - job.finishedAt > FILE_TTL_MS) {
        await fs.rm(join(this.dir, id), { recursive: true, force: true }).catch(() => undefined);
        this.jobs.delete(id);
      }
    }
    for (const [token, t] of this.tickets) if (t.expires < now) this.tickets.delete(token);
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
