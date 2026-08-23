/**
 * Entita' aggregata per l'accuratezza storica dei mercati sulle partite di una
 * specifica squadra, utile per analisi future team-by-team.
 */
import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('team_market_stats')
@Index(['marketKey', 'teamExternalId'], { unique: true })
export class TeamMarketStatsEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  marketKey!: string;

  @Column()
  teamExternalId!: string;

  @Column({ default: 0 })
  hitCount!: number;

  @Column({ default: 0 })
  missCount!: number;

  @Column('float', { default: 0 })
  accuracy!: number;

  @UpdateDateColumn()
  updatedAt!: Date;
}
