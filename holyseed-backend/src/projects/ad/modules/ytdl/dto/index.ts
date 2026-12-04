import { IsIn, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';

export const YTDL_HEIGHTS = [144, 240, 360, 480, 720, 1080, 1440, 2160] as const;

export class YtdlInfoDto {
  @IsString()
  @MaxLength(500)
  url: string;
}

export class YtdlStartDto {
  @IsString()
  @MaxLength(500)
  url: string;

  @IsIn(['video', 'audio'])
  kind: 'video' | 'audio';

  /** 영상일 때 최대 세로 해상도. 비우면 가장 높은 화질 */
  @IsOptional()
  @IsInt()
  @IsIn(YTDL_HEIGHTS as unknown as number[])
  height?: number;
}

export class YtdlJobDto {
  @IsString()
  @MaxLength(64)
  id: string;
}
