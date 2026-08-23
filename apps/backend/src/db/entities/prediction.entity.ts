/**
 * Entita' append-only che salva uno snapshot completo del pronostico generato
 * per un match, cosi' da poterlo verificare in seguito contro il risultato reale.
 */
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { PredictionMarkets } from '../../types/domain';

@Entity('predictions')
export class PredictionEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  matchExternalId!: string;

  @Column('simple-json')
  marketsSnapshot!: PredictionMarkets;

  @Column()
  bestPickMarketKey!: string;

  @Column()
  bestPickOutcomeLabel!: string;

  @Column('float')
  bestPickProbability!: number;

  @Column('float')
  bestPickConfidence!: number;

  @Column('float')
  bestPickEstimatedOdds!: number;

  @Column({ default: false })
  bestPickFromAi!: boolean;

  @Column({ nullable: true })
  aiModelVersion?: string;

  @Column({ type: 'boolean', nullable: true })
  bestPickVerifiedCorrect?: boolean | null;

  @CreateDateColumn()
  createdAt!: Date;
}
