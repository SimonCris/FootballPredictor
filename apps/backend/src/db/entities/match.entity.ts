/**
 * Entita' che persiste i match esposti dal backend insieme allo stato della
 * sincronizzazione del risultato finale recuperato dai provider esterni.
 */
import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('matches')
export class MatchEntity {
  @PrimaryColumn()
  externalId!: string;

  @Column()
  leagueCode!: string;

  @Column()
  utcDate!: string;

  @Column()
  status!: string;

  @Column()
  homeTeamExternalId!: string;

  @Column()
  awayTeamExternalId!: string;

  @Column({ nullable: true })
  venue?: string;

  @Column({ type: 'int', nullable: true })
  matchday?: number;

  @Column({ nullable: true })
  source?: string;

  @Column({ type: 'int', nullable: true })
  finalScoreHome?: number;

  @Column({ type: 'int', nullable: true })
  finalScoreAway?: number;

  @Column({ default: false })
  resultSynced!: boolean;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
