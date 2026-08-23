/**
 * Repository fail-safe: ogni funzione prova a usare SQLite ma non propaga mai
 * errori al chiamante. In caso di problema logga un warning e ritorna un
 * valore neutro, cosi' la persistenza non puo' rompere le request HTTP.
 */
import { DataSource, LessThanOrEqual } from 'typeorm';
import { Match } from '../../types/domain';
import { logger } from '../../utils/logger';
import { AppDataSource, ensureOperationalDataSource } from '../data-source';
import { MatchEntity } from '../entities/match.entity';

export async function upsertMatch(
  match: Match,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    await activeDataSource.getRepository(MatchEntity).upsert(
      {
        externalId: match.id,
        leagueCode: match.leagueCode,
        utcDate: match.utcDate,
        status: match.status,
        homeTeamExternalId: match.homeTeam.id,
        awayTeamExternalId: match.awayTeam.id,
        venue: match.venue,
        matchday: match.matchday,
        source: match.source,
      },
      ['externalId']
    );
  } catch (error) {
    logger.warn(`Impossibile persistere il match ${match.id}`, error);
  }
}

export async function findMatchesPendingResultSync(
  dataSource: DataSource = AppDataSource
): Promise<MatchEntity[]> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    return activeDataSource.getRepository(MatchEntity).find({
      where: {
        resultSynced: false,
        utcDate: LessThanOrEqual(new Date().toISOString()),
      },
      order: {
        utcDate: 'ASC',
      },
    });
  } catch (error) {
    logger.warn('Impossibile recuperare i match in attesa di sincronizzazione risultato', error);
    return [];
  }
}

export async function findMatchByExternalId(
  externalId: string,
  dataSource: DataSource = AppDataSource
): Promise<MatchEntity | null> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    return activeDataSource.getRepository(MatchEntity).findOneBy({ externalId });
  } catch (error) {
    logger.warn(`Impossibile leggere il match ${externalId}`, error);
    return null;
  }
}

export async function markMatchResult(
  externalId: string,
  finalScoreHome: number,
  finalScoreAway: number,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    await activeDataSource.getRepository(MatchEntity).update(
      { externalId },
      {
        finalScoreHome,
        finalScoreAway,
        status: 'FINISHED',
        resultSynced: true,
      }
    );
  } catch (error) {
    logger.warn(`Impossibile aggiornare il risultato del match ${externalId}`, error);
  }
}

export async function markMatchResultSyncGivenUp(
  externalId: string,
  dataSource: DataSource = AppDataSource
): Promise<void> {
  try {
    const activeDataSource = await ensureOperationalDataSource(dataSource);
    await activeDataSource.getRepository(MatchEntity).update({ externalId }, { resultSynced: true });
  } catch (error) {
    logger.warn(`Impossibile marcare come chiuso il sync risultati per ${externalId}`, error);
  }
}
