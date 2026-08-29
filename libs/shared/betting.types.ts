/**
 * Modelli TypeScript condivisi per il modulo "Schedina AI" (generazione di
 * schedine di calcio calcolate dal motore statistico/AI già presente nel
 * backend). Questa è la definizione CANONICA di riferimento richiesta dalla
 * struttura del monorepo (/libs/shared).
 *
 * NOTA IMPORTANTE su come viene effettivamente consumata in questo monorepo:
 * il backend (apps/backend, tsconfig con `rootDir: "src"`, compilato con
 * `tsc`/`ts-node-dev`) e il frontend (apps/frontend, Angular CLI/ng-packagr)
 * non hanno oggi un vero build step condiviso via npm workspaces per un
 * pacchetto `/libs/shared` (non è presente né in `workspaces` di
 * package.json né in `angular.json`): tutti gli altri modelli di dominio
 * del progetto (Match, League, Prediction, ecc.) sono infatti già duplicati
 * "a mano" tra `apps/backend/src/types/domain.ts` e
 * `apps/frontend/src/app/core/models/*.model.ts`, tenuti sincronizzati
 * manualmente. Per coerenza con questa convenzione esistente, questo file
 * NON viene importato direttamente: è la fonte di verità concettuale, e le
 * due copie funzionanti si trovano in:
 *  - apps/backend/src/types/betting.ts
 *  - apps/frontend/src/app/core/models/betting.model.ts
 * Se in futuro si vuole introdurre un vero pacchetto npm condiviso
 * (`@football-predictor/shared`), aggiungere `libs/shared` a `workspaces`
 * in package.json, dargli un proprio `package.json`/`tsconfig.json` con
 * build step, e sostituire le due copie con un import reale.
 */

/** Singolo evento (partita + mercato + giocata) all'interno di una schedina. */
export interface BettingEvent {
  id: string;
  /** Nome del campionato, es. "Serie A". */
  campionato: string;
  /** "Squadra Casa - Squadra Trasferta". */
  partita: string;
  /** Nome del mercato scelto, es. "Doppia Chance", "Esito Finale 1X2". */
  mercato: string;
  /** Giocata specifica all'interno del mercato, es. "1X", "Over 1.5", "2". */
  giocata: string;
  /** Quota decimale stimata per questa giocata (tra BETTING_MIN_SINGLE_ODDS e BETTING_MAX_SINGLE_ODDS). */
  quota: number;
  /** Esito/i previsto dal motore AI in forma leggibile (etichetta della giocata). */
  esitoPrevisto: string;
  /** Indice di affidabilità 0-100 calcolato dal motore statistico/AI. */
  affidabilita: number;
}

/** Schedina completa generata dall'AI: 5-7 eventi con quota totale nel range target. */
export interface BettingTicket {
  id: string;
  /** Prodotto delle quote di tutti gli eventi, arrotondato a 3 decimali. */
  quotaTotale: number;
  importoGiocato: number;
  /** importoGiocato * quotaTotale, arrotondato a 2 decimali. */
  vincitaPotenziale: number;
  eventi: BettingEvent[];
  /** Media delle affidabilità dei singoli eventi, 0-100. */
  affidabilitaTotale: number;
}

/**
 * Piano di scommesse incrementali: una sequenza di schedine (una per
 * settimana) con importo giocato crescente, calcolato assumendo il
 * reinvestimento del capitale ottenuto vincendo la schedina della settimana
 * precedente (crescita composta "ottimistica": vedi
 * services/betting-ai.service.ts per i dettagli e i limiti di questa
 * assunzione).
 */
export interface BettingPlan {
  /** Capitale finale che il piano punta a raggiungere. */
  obiettivo: number;
  /** Quota media effettiva delle schedine generate nel piano. */
  quotaMedia: number;
  /** Una voce per settimana, in ordine cronologico. */
  tickets: BettingTicket[];
}
