/**
 * Entita' aggregata per l'accuratezza storica dei mercati verificabili,
 * mantenuta sia per singolo campionato sia, tramite aggregazione, a livello globale.
 */
import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('market_stats')
@Index(['marketKey', 'leagueCode'], { unique: true })
export class MarketStatsEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  marketKey!: string;

  @Column()
  leagueCode!: string;

  @Column({ default: 0 })
  hitCount!: number;

  @Column({ default: 0 })
  missCount!: number;

  @Column('float', { default: 0 })
  accuracy!: number;

  @UpdateDateColumn()
  updatedAt!: Date;
}
