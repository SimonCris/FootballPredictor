/**
 * Persiste in modo fail-safe squadre e match normalizzati esposti dal backend.
 */
import { DataSource } from 'typeorm';
import { Match } from '../types/domain';
import { AppDataSource } from '../db/data-source';
import { upsertMatch } from '../db/repositories/match.repository';
import { upsertTeam } from '../db/repositories/team.repository';
import { logger } from '../utils/logger';

export async function persistMatchAndTeams(
  match: Match,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    await upsertTeam(
      {
        id: match.homeTeam.id,
        name: match.homeTeam.name,
        shortName: match.homeTeam.shortName,
        leagueCode: match.leagueCode,
      },
      dataSource
    );
    await upsertTeam(
      {
        id: match.awayTeam.id,
        name: match.awayTeam.name,
        shortName: match.awayTeam.shortName,
        leagueCode: match.leagueCode,
      },
      dataSource
    );
    await upsertMatch(match, dataSource);
  } catch (error) {
    logger.warn(`Impossibile persistere match e squadre per ${match.id}`, error);
  }
}
