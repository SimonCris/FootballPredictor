/**
 * Repository fail-safe: ogni funzione prova a usare SQLite ma non propaga mai
 * errori al chiamante. In caso di problema logga un warning e ritorna un
 * valore neutro, cosi' la persistenza non puo' rompere le request HTTP.
 */
import { DataSource } from 'typeorm';
import { AppDataSource, ensureOperationalDataSource } from '../data-source';
import { TeamEntity } from '../entities/team.entity';
import { logger } from '../../utils/logger';

interface TeamUpsertInput {
  id: string;
  name: string;
  shortName?: string;
  leagueCode?: string;
}

export async function upsertTeam(
  team: TeamUpsertInput,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    await activeDataSource.getRepository(TeamEntity).upsert(
      {
        externalId: team.id,
        name: team.name,
        shortName: team.shortName,
        leagueCode: team.leagueCode,
      },
      ['externalId']
    );
  } catch (error) {
    logger.warn(`Impossibile persistere la squadra ${team.id}`, error);
  }
}
