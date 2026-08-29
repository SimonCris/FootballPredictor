/**
 * Entita' append-only che salva uno snapshot completo del pronostico generato
 * per un match, cosi' da poterlo verificare in seguito contro il risultato reale.
 */
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { Prediction, PredictionMarkets } from '../../types/domain';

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

  /**
   * Snapshot COMPLETO dell'oggetto `Prediction` (incluse le statistiche
   * `stats.homeForm/awayForm/headToHead/standings/marketOdds` e
   * `dataQuality.insufficientData`), nullable per compatibilita' con le righe
   * salvate prima dell'introduzione di questo campo. Necessario per poter
   * ricostruire in un secondo momento, per il training reale del modello AI,
   * l'INTERO vettore di feature (`buildCandidateFeatureSets`) con cui l'AI
   * Supervisor valuta i candidati: le colonne "granulari" sopra bastano per
   * le dashboard/query rapide ma NON contengono i dati di contesto partita
   * necessari a ricalcolare le feature (forma, classifica, H2H, quote).
   */
  @Column('simple-json', { nullable: true })
  fullPredictionSnapshot?: Prediction;

  @CreateDateColumn()
  createdAt!: Date;
}
