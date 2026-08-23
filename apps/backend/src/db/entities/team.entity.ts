/**
 * Entita' che persiste le squadre normalizzate gia' viste dal backend.
 * La chiave primaria coincide con l'id esterno composito usato nel dominio
 * (es. "football-data:123"), cosi' evitiamo mapping aggiuntivi.
 */
import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('teams')
export class TeamEntity {
  @PrimaryColumn()
  externalId!: string;

  @Column()
  name!: string;

  @Column({ nullable: true })
  shortName?: string;

  @Column({ nullable: true })
  leagueCode?: string;
}
