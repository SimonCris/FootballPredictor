import 'reflect-metadata';
import path from 'path';
import { DataSource } from 'typeorm';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { MarketStatsEntity } from './entities/market-stats.entity';
import { MatchEntity } from './entities/match.entity';
import { PredictionEntity } from './entities/prediction.entity';
import { TeamEntity } from './entities/team.entity';
import { TeamMarketStatsEntity } from './entities/team-market-stats.entity';

// Convenzione allineata all'AI Supervisor: i processi npm del backend vengono
// eseguiti con `process.cwd()` gia' posizionato nella root del pacchetto backend.
const resolvedDbPath = path.resolve(process.cwd(), env.dbPath);

export const AppDataSource = new DataSource({
  type: 'better-sqlite3',
  database: resolvedDbPath,
  synchronize: env.dbSynchronize,
  logging: env.dbLogging,
  entities: [TeamEntity, MatchEntity, PredictionEntity, MarketStatsEntity, TeamMarketStatsEntity],
});

let initialized = false;

export async function ensureDataSourceInitialized(): Promise<DataSource> {
  try {
    if (!initialized) {
      await AppDataSource.initialize();
      initialized = true;
    }
    return AppDataSource;
  } catch (error) {
    initialized = false;
    logger.warn('Impossibile inizializzare il DataSource SQLite', error);
    throw error;
  }
}

export async function ensureOperationalDataSource(
  dataSource: DataSource = AppDataSource
): Promise<DataSource> {
  if (dataSource === AppDataSource) {
    return ensureDataSourceInitialized();
  }

  try {
    if (!dataSource.isInitialized) {
      await dataSource.initialize();
    }
    return dataSource;
  } catch (error) {
    logger.warn('Impossibile inizializzare il DataSource richiesto', error);
    throw error;
  }
}

export async function closeDataSource(): Promise<void> {
  if (initialized && AppDataSource.isInitialized) {
    await AppDataSource.destroy();
    initialized = false;
  }
}
