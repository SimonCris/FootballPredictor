/**
 * Servizio che espone le partite della prossima giornata per un campionato,
 * con caching per ridurre le chiamate ai provider esterni.
 */
import { env } from '../config/env';
import { League, Match } from '../types/domain';
import { getOrSetCache } from './cache.service';
import { indexMatches } from './match-index.service';
import { persistMatchAndTeams } from './match-storage.service';
import { providerManager } from './provider-manager';

export async function getNextMatchday(league: League): Promise<Match[]> {
  const cacheKey = `matchday:${league.code}`;
  const matches = await getOrSetCache(cacheKey, env.cacheTtlMatchday, () =>
    providerManager.getNextMatchday(league)
  );
  indexMatches(matches);
  await Promise.all(matches.map((match) => persistMatchAndTeams(match)));
  return matches;
}
