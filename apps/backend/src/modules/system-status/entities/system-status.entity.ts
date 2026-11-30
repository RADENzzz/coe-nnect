import {
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export type SystemStatusSeverity =
  | 'info'
  | 'success'
  | 'warning'
  | 'critical'
  | 'maintenance';

export type TitleAnimation =
  | 'none'
  | 'fade'
  | 'float'
  | 'pop'
  | 'glow';

export type GifPosition = 'top' | 'bottom' | 'left' | 'right';

@Entity('system_status')
export class SystemStatus {
  @PrimaryColumn({ name: 'status_id', type: 'smallint' })
  statusId: number;

  @Column({ type: 'boolean', default: false })
  enabled: boolean;

  @Column({ type: 'text', default: 'info' })
  severity: SystemStatusSeverity;

  @Column({ type: 'text', nullable: true })
  title: string | null;

  @Column({ type: 'text', nullable: true })
  message: string | null;

  /** Public Supabase Storage URL for the notice's looping GIF. */
  @Column({ name: 'gif_url', type: 'text', nullable: true })
  gifUrl: string | null;

  /** CSS effect applied to the notice title. */
  @Column({ name: 'title_animation', type: 'text', default: 'none' })
  titleAnimation: TitleAnimation;

  /**
   * GIF placement. `left`/`right` apply on large screens; phones fall back
   * to `top` in the renderer without changing this stored value.
   */
  @Column({ name: 'gif_position', type: 'text', default: 'top' })
  gifPosition: GifPosition;

  /**
   * App-wide access gate. When true, only the hidden developer
   * (`administrator`) account may sign in or call the API.
   */
  @Column({ name: 'maintenance_mode', type: 'boolean', default: false })
  maintenanceMode: boolean;

  @Column({ name: 'suppress_until', type: 'timestamptz', nullable: true })
  suppressUntil: Date | null;

  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}