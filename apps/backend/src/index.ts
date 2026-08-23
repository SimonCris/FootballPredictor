import 'reflect-metadata';
/**
 * Entry point del backend Express. Avvia il server HTTP ed espone l'API
 * REST sotto /api (vedi src/routes/index.ts).
 */
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { env } from './config/env';
import { apiRouter } from './routes';
import { startResultsSyncScheduler } from './services/results-sync.service';
import { logger } from './utils/logger';

const app = express();

app.use(cors({ origin: env.corsOrigin }));
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', env: env.nodeEnv });
});

app.use('/api', apiRouter);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Risorsa non trovata' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  logger.error('Errore non gestito', err);
  res.status(500).json({ error: 'Errore interno del server' });
});

app.listen(env.port, () => {
  logger.info(`Backend in ascolto su http://localhost:${env.port} (env: ${env.nodeEnv})`);
  if (env.nodeEnv !== 'test') {
    startResultsSyncScheduler();
  }
});
