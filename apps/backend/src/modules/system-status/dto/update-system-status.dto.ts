import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export const SYSTEM_STATUS_SEVERITIES = [
  'info',
  'success',
  'warning',
  'critical',
  'maintenance',
] as const;

export const TITLE_ANIMATIONS = [
  'none',
  'fade',
  'float',
  'pop',
  'glow',
] as const;

export const GIF_POSITIONS = [
  'top',
  'bottom',
  'left',
  'right',
] as const;

export class UpdateSystemStatusDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(SYSTEM_STATUS_SEVERITIES)
  severity?: (typeof SYSTEM_STATUS_SEVERITIES)[number];

  /** Block sign-in and API access for everyone except the dev account. */
  @IsOptional()
  @IsBoolean()
  maintenanceMode?: boolean;

  @ValidateIf((o) => o.enabled === true)
  @IsString()
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  message?: string | null;

  /** Explicit null clears the current GIF. */
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  gifUrl?: string | null;

  @IsOptional()
  @IsIn(TITLE_ANIMATIONS)
  titleAnimation?: (typeof TITLE_ANIMATIONS)[number];

  @IsOptional()
  @IsIn(GIF_POSITIONS)
  gifPosition?: (typeof GIF_POSITIONS)[number];
}
