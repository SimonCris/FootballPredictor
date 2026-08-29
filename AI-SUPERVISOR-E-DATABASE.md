# AI Supervisor e Database: funzionamento, aggiornamento e sincronizzazione

Questo documento spiega, per l'attuale stato del monorepo:

1. come funziona il modulo **AI Supervisor** integrato nel backend;
2. come viene popolato/aggiornato il **database SQLite** (`predictor.db`);
3. quali passi sono **automatici** e quali richiedono un'azione **manuale**.

> Riferimento file principali: `apps/backend/src/services/ai-supervisor.service.ts`,
> `apps/backend/src/ai/feature-builder.ts`, `apps/backend/src/db/**`,
> `apps/backend/src/services/results-sync.service.ts`,
> `apps/backend/src/scripts/export-training-data.ts`, `ai_training/train_bestpick_model.py`.

---

## 1. Architettura generale

```
prediction.service.ts        →  calcola 1X2, Over/Under, BTTS, doppia chance,
                                  confidenza, quota stimata (motore statistico
                                  deterministico, nessuna AI coinvolta qui)
        ↓
markets.service.ts           →  calcola i mercati estesi (HT/FT, multigol,
                                  combo, ecc.) e costruisce la lista di
                                  "candidati" di mercato con uno score
                                  deterministico (scoreFallback)
        ↓
ai-supervisor.service.ts     →  (opzionale) rivaluta gli STESSI candidati con
                                  un modello ONNX e sceglie il bestPick finale
        ↓
prediction-storage.service.ts → salva partita/squadre/pronostico nel DB SQLite
```

Il motore statistico (probabilità, xG, confidenza, quote) **non cambia mai**:
l'AI Supervisor non ricalcola nulla, si limita a scegliere quale mercato tra
quelli già calcolati proporre come pronostico principale (`bestPick`).

---

## 2. Come funziona l'AI Supervisor

### 2.1 Attivazione (`apps/backend/.env`)

```dotenv
AI_SUPERVISOR_ENABLED=true                       # false = usa solo lo score deterministico
AI_SUPERVISOR_MODEL_PATH=models/bestpick-model.onnx
```

Comportamento **fail-safe** (nessuna richiesta HTTP può mai rompersi per colpa dell'AI):

- se `AI_SUPERVISOR_ENABLED=false` → non viene nemmeno caricato il modello, si usa
  direttamente il best-pick deterministico storico;
- se il pacchetto opzionale `onnxruntime-node` non è installato → fallback automatico;
- se il file `.onnx` indicato non esiste → fallback automatico;
- se il modello ONNX genera un errore in fase di inferenza → fallback automatico
  per quel singolo candidato (score neutro).

In tutti questi casi il campo di risposta `usedFallback: true` lo segnala esplicitamente.

### 2.2 Cosa succede per ogni partita

1. `markets.service.ts` produce la lista dei candidati (`matchResult1x2`,
   `doubleChance`, `overUnder`, `bothTeamsToScore`, `multigoal`, `teamToScore.*`,
   `exactTotalGoals`, mercati HT/ST, combo, ecc.), ciascuno con probabilità,
   confidenza, quota stimata e uno score deterministico.
2. Per ogni candidato viene costruito un **vettore di 18 feature numeriche**
   (`apps/backend/src/ai/feature-builder.ts` → `buildCandidateFeatureSets`):
   - feature del mercato: probabilità, confidenza, quota fair, "appetibilità"
     della quota, spread probabilità vs complementare, tipo di mercato
     (codificato), complessità (singolo/combo);
   - feature di contesto partita: xG casa/trasferta (stimati), forma recente
     casa/trasferta, delta classifica, delta scontri diretti, skew quote
     bookmaker, numero bookmaker aggregati, flag "dati insufficienti";
   - feature storiche: accuratezza storica di quel tipo di mercato,
     accuratezza storica per campionato (lette dal DB, con fallback neutro
     `0.5` se non ci sono ancora dati storici).
3. Se l'AI è abilitata, ogni vettore viene passato al modello ONNX
   (`onnxruntime-node`), che restituisce due output (`label`, `probabilities`);
   il backend usa `probabilities[1]` (probabilità della classe "candidato
   corretto") come `scoreAI`.
4. Vince, **tra i soli candidati con quota stimata >= `MIN_BEST_PICK_ODDS`**
   (default 1.15, configurabile in `.env`), quello con `scoreAI` più alto →
   diventa il `bestPick` finale della partita. Questo filtro è un vincolo
   rigido applicato *dopo* lo scoring AI/deterministico: nessun candidato
   sotto la soglia può mai vincere, anche se il modello (o lo score
   deterministico) gli assegna il punteggio più alto in assoluto — evita che
   pronostici "banali" ma sicurissimi (es. "Over 0.5" al 95% a quota 1.01)
   vengano proposti come pronostico principale. Se **nessun** candidato
   raggiunge la soglia (partita estremamente sbilanciata), si ricade
   sull'intero elenco per garantire comunque una scelta.
5. In sviluppo (`NODE_ENV != production`) la risposta include il campo di
   debug `prediction.aiSupervisor` con `enabled`, `usedFallback`,
   `modelVersion`, `scoreAI`/`scoreFallback` per il bestPick e per **tutte**
   le alternative valutate — utile per verificare se il modello reale è
   davvero in uso o se si sta usando il fallback.

### 2.2-bis Quota minima invalicabile (`MIN_BEST_PICK_ODDS`)

```dotenv
MIN_BEST_PICK_ODDS=1.15   # default; valore consigliato 1.15-1.20
```

Sia il motore deterministico (`pickBestOverall` in `markets.service.ts`) sia
l'AI Supervisor (`evaluateAllCandidates` in `ai-supervisor.service.ts`)
applicano questo stesso filtro rigido come **ultimo passo**, dopo aver
calcolato lo score di ogni candidato:

- si scartano tutti i candidati con quota stimata sotto `MIN_BEST_PICK_ODDS`;
- si sceglie il migliore (per score) tra quelli rimasti;
- se nessuno supera la soglia, si ricade sull'intero elenco (safety net) per
  evitare di non proporre alcun pronostico.

Questo garantisce che il `bestPick` mostrato in home/dettaglio partita sia
sempre un compromesso tra probabilità alta **e** un ritorno minimo
accettabile, indipendentemente da eventuali derive del modello ONNX
addestrato (es. modelli allenati su pochi dati o dati sintetici che
premiano solo la probabilità grezza senza considerare la quota).

### 2.3 Come si addestra/aggiorna il modello reale (SEMPRE MANUALE)

Non esiste retraining automatico o schedulato. La sequenza per ottenere un
modello reale (non il dummy di test) è interamente manuale:

```powershell
# 1. Assicurarsi che nel DB ci siano abbastanza pronostici con snapshot
#    completo e partite con risultato reale sincronizzato (vedi sezione 3)

# 2. Esportare il dataset di training dal DB (root apps/backend)
cd apps/backend
npm run build
node dist/scripts/export-training-data.js --output ../../ai_training/training_data.csv

# 3. Installare le dipendenze Python (una tantum)
cd ../../ai_training
pip install -r requirements.txt

# 4. Addestrare ed esportare in ONNX
python train_bestpick_model.py --input training_data.csv --output ../apps/backend/models/bestpick-model.onnx

# 5. Riavviare il backend: il nuovo modello viene ricaricato al primo utilizzo
```

Lo script di export (`export-training-data.ts`):

- legge dalla tabella `matches` tutte le righe con `resultSynced = true` e
  punteggio finale noto;
- per ognuna recupera l'ultimo `PredictionEntity` salvato con
  `fullPredictionSnapshot` (lo snapshot completo del `Prediction` originale,
  incluse forma/H2H/classifica/quote);
- ricostruisce gli STESSI candidati/feature usati a runtime
  (`buildMarketCandidates` + `buildCandidateFeatureSets`), per garantire che
  il modello venga addestrato su feature identiche a quelle usate in
  produzione;
- etichetta ogni riga con `evaluateMarketOutcome` (0/1: il candidato si è
  verificato corretto rispetto al risultato reale?), scartando i mercati non
  verificabili con i soli dati full-time forniti dai provider gratuiti
  (es. risultato primo tempo/secondo tempo).

Righe/partite prive di `fullPredictionSnapshot` (es. salvate prima
dell'introduzione di questo campo) vengono automaticamente escluse
dall'export.

**Nota realistica**: con un solo turno di campionato il dataset reale sarà
molto piccolo (poche decine di righe): è un training "proof of concept", da
ripetere periodicamente man mano che si accumulano più partite/risultati
reali nel DB, per ottenere un modello via via più affidabile.

### 2.3-bis Pipeline automatica end-to-end (`run_full_pipeline.py`)

I passi manuali descritti in 2.3 e 3.3 (popolare il DB, sincronizzare i
risultati reali, esportare il CSV, riaddestrare il modello) possono essere
eseguiti tutti in un solo comando con lo script orchestratore:

```powershell
cd ai_training
pip install -r requirements.txt   # una tantum (aggiunge anche "requests")

python run_full_pipeline.py
```

Il backend deve essere già avviato e raggiungibile (default
`http://localhost:3000`). Lo script esegue in sequenza:

1. **Popolamento DB**: per ogni campionato (default `SA,PL,PD,FL1,BL1`)
   chiama `GET /api/matchday?league=...` e poi `GET /api/match/:id/predictions`
   per ogni partita trovata, così da salvare/aggiornare partite e pronostici
   nel DB (equivalente al passo automatico 3.2, ma innescato esplicitamente).
2. **Sincronizzazione risultati**: chiama `POST /api/admin/sync-results`
   (equivalente al trigger manuale 3.3).
3. **Export training CSV**: esegue
   `node dist/scripts/export-training-data.js` (richiede che il backend sia
   stato compilato con `npm run build`).
4. **Controllo `--min-rows`**: se il CSV esportato ha meno righe della soglia
   minima (default 1), lo script si ferma qui con **exit code 2** e **non
   allena** il modello, per evitare di sovrascrivere un modello funzionante
   con uno privo di segnale utile (caso tipico quando non ci sono ancora
   partite concluse con risultato reale).
5. **Training**: se la soglia è superata, esegue
   `python train_bestpick_model.py` e sovrascrive
   `apps/backend/models/bestpick-model.onnx`.

Lo script **non riavvia il backend**: se il training va a buon fine, va
riavviato manualmente il processo Node perché il nuovo modello ONNX venga
ricaricato (lo script stampa un promemoria esplicito a fine esecuzione).

Flag principali (`python run_full_pipeline.py --help` per l'elenco completo):

| Flag | Effetto |
|---|---|
| `--api-base-url` | URL base del backend (default `http://localhost:3000`) |
| `--leagues SA,PL,...` | Elenco campionati da popolare |
| `--skip-populate` | Salta il passo 1 (usa solo dati già presenti nel DB) |
| `--skip-sync` | Salta il passo 2 (sincronizzazione risultati) |
| `--min-rows N` | Soglia minima di righe CSV per procedere col training (default 1) |
| `--csv-output` / `--model-output` | Percorsi personalizzati per CSV e modello ONNX |

Esempio verificato: con un DB "pulito" e partite tutte future (nessun
risultato reale ancora disponibile), la pipeline popola correttamente il DB,
esegue la sincronizzazione (0 aggiornamenti attesi), esporta un CSV vuoto
(0 righe) e si ferma correttamente al controllo `--min-rows` senza toccare
il modello esistente — comportamento atteso e sicuro per l'uso quotidiano
finché non si accumulano partite concluse nel DB.

### 2.4 Modello "dummy" (solo per test di wiring, NON per uso reale)

```powershell
python scripts/create_dummy_onnx_model.py
```

Genera un modello ONNX fittizio (pesi lineari arbitrari) utile solo per
verificare che l'integrazione tecnica (caricamento modello, inferenza,
fallback) funzioni. Non ha alcun valore predittivo: va sempre sostituito con
un modello addestrato realmente da `train_bestpick_model.py` prima di
qualunque uso in produzione.

---

## 3. Come viene aggiornato e sincronizzato il database

Il DB è SQLite (`apps/backend/predictor.db`, gestito con TypeORM). A
differenza del training AI, qui **buona parte del flusso è automatica**.

### 3.1 Configurazione (`apps/backend/.env`)

```dotenv
DB_PATH=predictor.db
DB_SYNCHRONIZE=true          # crea/aggiorna automaticamente lo schema in dev
DB_LOGGING=false
RESULTS_SYNC_INTERVAL_MINUTES=60
```

### 3.2 Scrittura di partite e pronostici — AUTOMATICA

Ogni volta che viene chiamato:

- `GET /api/matchday?league=CODE` → squadre e partite del turno vengono
  salvate/aggiornate in `teams` e `matches` (fail-safe: se il salvataggio
  fallisce, la risposta HTTP non si rompe, viene solo loggato un warning);
- `GET /api/match/:id/predictions` → oltre a quanto sopra, il pronostico
  completo viene salvato nella tabella `predictions`, incluso lo snapshot
  completo (`fullPredictionSnapshot`) usato poi per il training reale.

Non serve alcuna azione manuale: basta usare normalmente l'app (o le API)
perché il DB si popoli.

### 3.3 Sincronizzazione dei risultati reali — AUTOMATICA + trigger MANUALE

- **Automatica**: allo start del backend (`src/index.ts`) parte
  `startResultsSyncScheduler()`, che ogni `RESULTS_SYNC_INTERVAL_MINUTES`
  (default 60 minuti) esegue `syncPendingMatchResults()`:
  1. cerca in `matches` le partite con `resultSynced = false` e data/ora già
     passata;
  2. per ognuna interroga i provider esterni (football-data.org, con
     fallback su TheSportsDB) chiedendo il risultato finale;
  3. se il risultato è disponibile, aggiorna `finalScoreHome`/
     `finalScoreAway`/`resultSynced` sul match e richiama
     `updateAccuracyFromResult`, che verifica l'ultimo pronostico salvato per
     quel match e aggiorna le statistiche di accuratezza storica
     (`market_stats`, `team_market_stats`) usate come feature dall'AI
     Supervisor;
  4. se una partita resta senza risultato disponibile per più di 3 giorni
     dalla data prevista, viene marcata "give up" per non ritentarla
     all'infinito.
- **Manuale on-demand**: la stessa logica può essere forzata subito, senza
  aspettare il timer, con:

  ```
  POST /api/admin/sync-results
  ```

  Risposta di esempio:

  ```json
  { "checked": 12, "updated": 5, "gaveUp": 0 }
  ```

  Utile soprattutto in sviluppo/test, per non dover aspettare fino a
  un'ora la sincronizzazione schedulata.

### 3.4 Riepilogo: cosa è manuale e cosa no

| Attività | Automatico? | Come |
|---|---|---|
| Salvataggio partite/squadre | ✅ Automatico | Effetto collaterale di `GET /api/matchday` |
| Salvataggio pronostici (con snapshot completo) | ✅ Automatico | Effetto collaterale di `GET /api/match/:id/predictions` |
| Sincronizzazione risultati reali | ✅ Automatico (scheduler ogni 60 min) | + trigger manuale `POST /api/admin/sync-results` |
| Aggiornamento accuracy storica mercati/squadre | ✅ Automatico | Scatta insieme alla sincronizzazione risultati |
| Export CSV di training dal DB | ❌ Manuale (o ⚙️ tramite `run_full_pipeline.py`) | `node dist/scripts/export-training-data.js` |
| Training del modello AI (XGBoost → ONNX) | ❌ Manuale (o ⚙️ tramite `run_full_pipeline.py`) | `python ai_training/train_bestpick_model.py` |
| Popolamento DB + sync + export + training in un solo comando | ⚙️ Semi-automatico (script) | `python ai_training/run_full_pipeline.py` (vedi 2.3-bis) |
| Attivazione del modello nel backend | ❌ Manuale | Impostare `AI_SUPERVISOR_ENABLED=true` + riavviare |
| Riavvio backend dopo un nuovo training | ❌ Manuale | Sempre richiesto, anche usando `run_full_pipeline.py` |

---

## 4. Verifiche utili

- Controllare se l'AI è davvero in uso (non in fallback): guardare il campo
  `prediction.aiSupervisor.usedFallback` nella risposta di
  `GET /api/match/:id/predictions` (solo in `NODE_ENV=development`).
- Controllare lo stato del DB direttamente: aprire `apps/backend/predictor.db`
  con un client SQLite (es. TablePlus, DB Browser for SQLite) e ispezionare
  le tabelle `teams`, `matches`, `predictions`, `market_stats`,
  `team_market_stats`.
- Forzare subito la sincronizzazione dei risultati per test:
  `curl -X POST http://localhost:3000/api/admin/sync-results`.
