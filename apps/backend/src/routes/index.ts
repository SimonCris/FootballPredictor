/**
 * Definizione delle rotte REST dell'API, montate sotto /api in src/index.ts.
 */
import { Router } from 'express';
import { triggerResultsSync } from '../controllers/admin.controller';
import { getBettingPlan, getBettingTicket } from '../controllers/betting.controller';
import { listLeagues } from '../controllers/leagues.controller';
import { getMatchPredictions } from '../controllers/match.controller';
import { getMatchday } from '../controllers/matchday.controller';
import { getTopPredictionsHandler } from '../controllers/top-predictions.controller';

export const apiRouter = Router();

apiRouter.get('/leagues', listLeagues);
apiRouter.get('/matchday', getMatchday);
apiRouter.get('/match/:id/predictions', getMatchPredictions);
apiRouter.get('/top-predictions', getTopPredictionsHandler);
apiRouter.get('/betting/ticket', getBettingTicket);
apiRouter.get('/betting/plan', getBettingPlan);
apiRouter.post('/admin/sync-results', triggerResultsSync);
