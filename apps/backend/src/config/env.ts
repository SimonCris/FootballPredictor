/**
 * Caricamento e validazione delle variabili d'ambiente.
 * Personalizzare i valori in apps/backend/.env (copiare da .env.example).
 */
import dotenv from 'dotenv';

dotenv.config();

function getEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`Variabile d'ambiente mancante: ${name}`);
  }
  return value;
}

function getEnvInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function getEnvFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseFloat(raw);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export const env = {
  port: getEnvInt('PORT', 3000),
  nodeEnv: getEnv('NODE_ENV', 'development'),
  isProduction: getEnv('NODE_ENV', 'development') === 'production',

  // CHANGE_ME: inserire la propria chiave gratuita ottenuta da football-data.org
  footballDataApiKey: getEnv('FOOTBALL_DATA_API_KEY', ''),
  footballDataBaseUrl: getEnv('FOOTBALL_DATA_BASE_URL', 'https://api.football-data.org/v4'),

  /**
   * True solo se è stata impostata una chiave reale (non vuota e diversa dal
   * placeholder di .env.example). Usato per evitare di tentare chiamate
   * HTTP a football-data.org destinate a fallire con 400/401 quando la
   * chiave non è ancora stata configurata, saltando subito al fallback
   * TheSportsDB e risparmiando tempo/retry inutili.
   */
  isFootballDataConfigured:
    !!process.env.FOOTBALL_DATA_API_KEY &&
    !process.env.FOOTBALL_DATA_API_KEY.startsWith('CHANGE_ME'),

  // Chiave pubblica di test "3" valida per TheSportsDB senza registrazione.
  theSportsDbApiKey: getEnv('THESPORTSDB_API_KEY', '3'),
  theSportsDbBaseUrl: getEnv('THESPORTSDB_BASE_URL', 'https://www.thesportsdb.com/api/v1/json'),

  cacheTtlMatchday: getEnvInt('CACHE_TTL_MATCHDAY', 900),
  cacheTtlPredictions: getEnvInt('CACHE_TTL_PREDICTIONS', 900),
  cacheTtlStandings: getEnvInt('CACHE_TTL_STANDINGS', 3600),
  cacheTtlOdds: getEnvInt('CACHE_TTL_ODDS', 1800),
  // Forma recente/H2H cambiano solo dopo che una squadra gioca una nuova
  // partita (raramente più di una volta ogni pochi giorni): un TTL lungo
  // riduce drasticamente le chiamate a football-data.org (limite free 10
  // richieste/minuto) quando più partite/pronostici condividono le stesse
  // squadre nello stesso turno di campionato.
  cacheTtlTeamForm: getEnvInt('CACHE_TTL_TEAM_FORM', 3600),
  cacheTtlHeadToHead: getEnvInt('CACHE_TTL_HEAD_TO_HEAD', 21600),

  // CHANGE_ME: chiave gratuita (free tier 500 richieste/mese, solo email, senza
  // carta di credito) ottenuta registrandosi su https://the-odds-api.com/
  // Usata per arricchire i pronostici con le quote reali dei bookmaker
  // (mercato 1X2), come segnale aggiuntivo oltre al modello statistico.
  // Se non impostata, il calcolo funziona comunque usando solo il modello
  // statistico (nessun errore, l'arricchimento viene semplicemente saltato).
  oddsApiKey: getEnv('ODDS_API_KEY', ''),
  oddsApiBaseUrl: getEnv('ODDS_API_BASE_URL', 'https://api.the-odds-api.com/v4'),
  isOddsApiConfigured:
    !!process.env.ODDS_API_KEY && !process.env.ODDS_API_KEY.startsWith('CHANGE_ME'),

  // CHANGE_ME (opzionale): abilita l'AI Supervisor (modello ONNX addestrato
  // offline) per la scelta del bestPick finale al posto dello score
  // euristico deterministico. Di default disabilitato: se true ma il
  // modello/pacchetto onnxruntime-node non sono disponibili, il backend
  // ricade automaticamente sullo score deterministico (nessun errore).
  aiSupervisorEnabled: getEnv('AI_SUPERVISOR_ENABLED', 'false') === 'true',
  // Percorso del modello ONNX, relativo alla root del pacchetto backend.
  aiSupervisorModelPath: getEnv('AI_SUPERVISOR_MODEL_PATH', 'models/bestpick-model.onnx'),

  // CHANGE_ME (opzionale): quota minima "invalicabile" sotto la quale un
  // pronostico non viene MAI proposto come bestPick, anche se
  // probabilità/confidenza sono altissime (es. "Over 0.5" al 95% ma quota
  // 1.01 non offre alcun ritorno reale a chi scommette). Si applica sia al
  // motore deterministico sia alla selezione finale dell'AI Supervisor, così
  // che nessuno dei due possa mai scegliere un pronostico troppo banale.
  // Default 1.15 (compromesso tra sicurezza e ritorno minimo accettabile).
  minBestPickOdds: getEnvFloat('MIN_BEST_PICK_ODDS', 1.15),

  // Database SQLite locale usato per persistere match e pronostici generati.
  // Il path e' relativo alla root del pacchetto backend (apps/backend).
  // `DB_SYNCHRONIZE=true` crea/aggiorna automaticamente lo schema in sviluppo.
  // `DB_LOGGING=true` abilita il logging SQL TypeORM per debug.
  // `RESULTS_SYNC_INTERVAL_MINUTES` controlla ogni quanto sincronizzare i risultati finali.
  dbPath: getEnv('DB_PATH', 'predictor.db'),
  dbSynchronize: getEnv('DB_SYNCHRONIZE', 'true') === 'true',
  dbLogging: getEnv('DB_LOGGING', 'false') === 'true',
  resultsSyncIntervalMinutes: getEnvInt('RESULTS_SYNC_INTERVAL_MINUTES', 60),

  httpTimeoutMs: getEnvInt('HTTP_TIMEOUT_MS', 8000),
  httpMaxRetries: getEnvInt('HTTP_MAX_RETRIES', 2),

  corsOrigin: getEnv('CORS_ORIGIN', 'http://localhost:4200'),

  // CHANGE_ME (opzionale): parametri del generatore di schedine AI
  // (services/betting-ai.service.ts). Controllano il range di quote sia
  // per il singolo evento sia per la schedina completa, così da riprodurre
  // lo stile "sicuro" di una schedina reale (eventi a quota bassa, quota
  // totale moderata). Vedi README per il significato di ciascun parametro.
  bettingMinSingleOdds: getEnvFloat('BETTING_MIN_SINGLE_ODDS', 1.16),
  bettingMaxSingleOdds: getEnvFloat('BETTING_MAX_SINGLE_ODDS', 1.5),
  bettingMinTotalOdds: getEnvFloat('BETTING_MIN_TOTAL_ODDS', 4.0),
  bettingMaxTotalOdds: getEnvFloat('BETTING_MAX_TOTAL_ODDS', 5.0),
  bettingMinEvents: getEnvInt('BETTING_MIN_EVENTS', 5),
  bettingMaxEvents: getEnvInt('BETTING_MAX_EVENTS', 7),
  // Affidabilità minima (0-100, spread di confidenza + probabilità) sotto la
  // quale un evento viene considerato troppo rischioso e scartato a priori,
  // indipendentemente dalla quota.
  bettingMinReliability: getEnvFloat('BETTING_MIN_RELIABILITY', 55),
};
