/**
 * Servizio "Schedina AI": genera automaticamente schedine di calcio in stile
 * "sicuro" (eventi a quota bassa, quota totale moderata), riusando
 * interamente il motore statistico/AI già presente nel backend (stessa
 * pipeline di services/prediction.service.ts + services/markets.service.ts,
 * incluso l'eventuale AI Supervisor ONNX se AI_SUPERVISOR_ENABLED=true) come
 * unica fonte delle probabilità/confidenza: questo modulo non introduce un
 * secondo modello, ma un livello di "selezione e validazione" sopra quello
 * già esistente.
 *
 * Pipeline:
 *  1. Recupera le partite della prossima giornata di TUTTI i campionati
 *     supportati (non solo i top 5) per avere un pool ampio di candidati.
 *  2. Calcola il pronostico completo di ciascuna partita (getMatchPrediction),
 *     con caching/fallback/retry già gestiti da quel livello.
 *  3. Per ciascuna partita valuta i 4 mercati "sicuri" richiesti (Doppia
 *     Chance, DC & Over/Under 1.5, Esito Finale 1X2, DC & Entrambe Segnano),
 *     calcolando per i mercati combo la probabilità CONGIUNTA ESATTA sulla
 *     stessa griglia di Poisson usata dal motore (non un prodotto di
 *     probabilità marginali indipendenti, statisticamente scorretto).
 *  4. Scarta gli eventi la cui quota stimata non rientra in
 *     [BETTING_MIN_SINGLE_ODDS, BETTING_MAX_SINGLE_ODDS] o la cui
 *     affidabilità è sotto BETTING_MIN_RELIABILITY ("validazione/scarto
 *     eventi troppo rischiosi").
 *  5. Compone una schedina di BETTING_MIN_EVENTS..BETTING_MAX_EVENTS eventi
 *     tra quelli superstiti, cercando (con una ricerca locale a scambi,
 *     "rigenerazione") una combinazione la cui quota totale rientri in
 *     [BETTING_MIN_TOTAL_ODDS, BETTING_MAX_TOTAL_ODDS].
 */
import { LEAGUES } from '../config/leagues';
import { env } from '../config/env';
import { Match, Prediction, MatchOutcome } from '../types/domain';
import { BettingEvent, BettingPlan, BettingTicket } from '../types/betting';
import { getNextMatchday } from './matchday.service';
import { getMatchPrediction } from './prediction.service';
import {
  computeDoubleChanceBttsJoint,
  computeDoubleChanceOverUnderJoint,
  DoubleChanceOutcome,
  fairOdds,
} from './markets.service';
import { average, roundTo } from '../utils/normalize';
import { logger } from '../utils/logger';

/** Linea gol usata per il mercato "DC & Over/Under 1.5" richiesto (schedina in stile "sicuro"). */
const DC_OVER_UNDER_LINE = 1.5;

/**
 * Determina il lato di doppia chance più probabile per una partita (1X o
 * X2, MAI "12": lo stile "sicuro" richiesto copre sempre uno dei due esiti
 * con la squadra favorita o il pareggio, non l'esclusione del pareggio).
 */
function pickDoubleChanceSide(prediction: Prediction): { outcome: DoubleChanceOutcome; label: string; probability: number } {
  const { oneOrDraw, drawOrTwo } = prediction.doubleChance;
  return oneOrDraw >= drawOrTwo
    ? { outcome: 'oneOrDraw', label: '1X', probability: oneOrDraw }
    : { outcome: 'drawOrTwo', label: 'X2', probability: drawOrTwo };
}

/** Estrae, se disponibile, la quota reale media dei bookmaker per l'esito 1X2 consigliato dal motore. */
function realOddsForSuggestedOutcome(prediction: Prediction): number | undefined {
  const marketOdds = prediction.stats.marketOdds;
  if (!marketOdds) return undefined;
  const map: Record<MatchOutcome, number> = {
    '1': marketOdds.averageOdds.home,
    X: marketOdds.averageOdds.draw,
    '2': marketOdds.averageOdds.away,
  };
  return roundTo(map[prediction.suggestedOutcome], 2);
}

/** Etichetta leggibile dell'esito 1X2 consigliato. */
const OUTCOME_LABELS: Record<MatchOutcome, string> = {
  '1': '1 (Vittoria Casa)',
  X: 'X (Pareggio)',
  '2': '2 (Vittoria Trasferta)',
};

/** Un candidato di mercato valutato per una partita, prima del filtro di eleggibilità. */
interface MarketCandidate {
  mercato: string;
  giocata: string;
  esitoPrevisto: string;
  probability: number; // percentuale 0-100
  quota: number;
}

/**
 * Calcola i 4 mercati "sicuri" richiesti per una partita. Ogni mercato combo
 * usa la probabilità congiunta ESATTA (griglia di Poisson), non un'
 * approssimazione per indipendenza.
 */
function buildMarketCandidatesForMatch(prediction: Prediction): MarketCandidate[] {
  const { expectedGoalsHome, expectedGoalsAway } = prediction.overUnder;
  const dc = pickDoubleChanceSide(prediction);

  const candidates: MarketCandidate[] = [];

  // 1) Doppia Chance IN (1X o X2).
  candidates.push({
    mercato: 'Doppia Chance',
    giocata: dc.label,
    esitoPrevisto: `Doppia chance ${dc.label}`,
    probability: dc.probability,
    quota: fairOdds(dc.probability),
  });

  // 2) DC IN & Over/Under 1.5 — la direzione (Over o Under) è quella con
  // probabilità di mercato maggiore per la linea 1.5, mai assunta a priori.
  const line15 = prediction.markets.overUnder.lines.find((l) => l.line === DC_OVER_UNDER_LINE);
  const overIsMoreLikely = (line15?.over ?? 0) >= (line15?.under ?? 0);
  const direction: 'over' | 'under' = overIsMoreLikely ? 'over' : 'under';
  const dcOuProbability = computeDoubleChanceOverUnderJoint(
    expectedGoalsHome,
    expectedGoalsAway,
    dc.outcome,
    DC_OVER_UNDER_LINE,
    direction
  );
  const ouLabel = `${direction === 'over' ? 'Over' : 'Under'} ${DC_OVER_UNDER_LINE}`;
  candidates.push({
    mercato: 'DC & Over/Under 1.5',
    giocata: `${dc.label} & ${ouLabel}`,
    esitoPrevisto: `Doppia chance ${dc.label} e ${ouLabel} gol`,
    probability: dcOuProbability,
    quota: fairOdds(dcOuProbability),
  });

  // 3) Esito Finale 1X2 — usa la quota reale di mercato se disponibile
  // (più realistica, coerente con i bookmaker), altrimenti la quota equa
  // stimata dal modello statistico.
  const mainProbability =
    prediction.suggestedOutcome === '1'
      ? prediction.probabilities.home
      : prediction.suggestedOutcome === 'X'
        ? prediction.probabilities.draw
        : prediction.probabilities.away;
  candidates.push({
    mercato: 'Esito Finale 1X2',
    giocata: prediction.suggestedOutcome,
    esitoPrevisto: OUTCOME_LABELS[prediction.suggestedOutcome],
    probability: mainProbability,
    quota: realOddsForSuggestedOutcome(prediction) ?? fairOdds(mainProbability),
  });

  // 4) DC & Entrambe Squadre Segnano — sempre GG (mai NG): lo stile
  // "sicuro" richiesto prevede sempre l'opzione "entrambe segnano".
  const dcBttsProbability = computeDoubleChanceBttsJoint(expectedGoalsHome, expectedGoalsAway, dc.outcome, 'yes');
  candidates.push({
    mercato: 'DC & Entrambe Segnano',
    giocata: `${dc.label} & GG`,
    esitoPrevisto: `Doppia chance ${dc.label} e entrambe le squadre segnano`,
    probability: dcBttsProbability,
    quota: fairOdds(dcBttsProbability),
  });

  return candidates;
}

/**
 * Calcola l'indice di affidabilità 0-100 di un candidato: guidato
 * principalmente dalla probabilità dell'esito stesso, con un piccolo peso
 * aggiuntivo dato dalla confidenza complessiva del motore su quella
 * partita (più alta se il modello è sicuro dell'esito 1X2 di base) e una
 * penalizzazione se i dati di forma recente non erano disponibili (stessa
 * logica di cautela già usata in prediction.service.ts/markets.service.ts
 * per `dataQuality.insufficientData`, qui con un fattore più mite perché i
 * mercati valutati sono più "larghi"/sicuri di un esito secco 1X2).
 */
function computeReliability(probability: number, prediction: Prediction): number {
  const confidenceFactor = prediction.confidence / 100;
  const insufficientDataPenalty = prediction.dataQuality.insufficientData ? 0.85 : 1;
  const weighted = probability * (0.7 + 0.3 * confidenceFactor) * insufficientDataPenalty;
  return roundTo(Math.min(100, Math.max(0, weighted)), 1);
}

/**
 * Sceglie, tra i 4 mercati candidati di una partita, il migliore che
 * soddisfa i vincoli "sicuri" della schedina (quota nel range consentito e
 * affidabilità minima): tra quelli eleggibili, il più affidabile. Ritorna
 * `undefined` se NESSUNO dei 4 mercati soddisfa i vincoli (partita scartata
 * perché troppo rischiosa o senza mercati abbastanza "spendibili").
 */
function buildBestEventForMatch(match: Match, prediction: Prediction): BettingEvent | undefined {
  const league = LEAGUES.find((l) => l.code === match.leagueCode);
  const candidates = buildMarketCandidatesForMatch(prediction);

  const eligible = candidates
    .map((c) => ({ ...c, affidabilita: computeReliability(c.probability, prediction) }))
    .filter(
      (c) =>
        c.quota >= env.bettingMinSingleOdds &&
        c.quota <= env.bettingMaxSingleOdds &&
        c.affidabilita >= env.bettingMinReliability
    );

  if (eligible.length === 0) return undefined;

  const best = [...eligible].sort((a, b) => b.affidabilita - a.affidabilita)[0];

  return {
    id: `${match.id}:${best.mercato}`,
    campionato: league?.name ?? match.leagueCode,
    partita: `${match.homeTeam.name} - ${match.awayTeam.name}`,
    mercato: best.mercato,
    giocata: best.giocata,
    quota: best.quota,
    esitoPrevisto: best.esitoPrevisto,
    affidabilita: best.affidabilita,
  };
}

/**
 * Recupera le partite della prossima giornata di tutti i campionati
 * supportati e costruisce l'evento "migliore" (se esiste) per ciascuna.
 * Tollerante ai fallimenti parziali: un campionato o una singola partita
 * che falliscono non bloccano gli altri (Promise.allSettled).
 */
async function collectCandidateEvents(): Promise<BettingEvent[]> {
  const matchesByLeague = await Promise.allSettled(LEAGUES.map((league) => getNextMatchday(league)));

  const allMatches = matchesByLeague.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    logger.warn(`Schedina AI: impossibile recuperare le partite per ${LEAGUES[index].name}`, result.reason);
    return [];
  });

  const predictionResults = await Promise.allSettled(
    allMatches.map(async (match) => ({ match, prediction: await getMatchPrediction(match) }))
  );

  const events: BettingEvent[] = [];
  for (const result of predictionResults) {
    if (result.status !== 'fulfilled') continue;
    const { match, prediction } = result.value;
    const event = buildBestEventForMatch(match, prediction);
    if (event) events.push(event);
  }
  return events;
}

/** Prodotto delle quote di un insieme di eventi (quota totale della schedina). */
function totalOddsOf(events: BettingEvent[]): number {
  return events.reduce((product, e) => product * e.quota, 1);
}

/**
 * Scambia, all'interno della selezione corrente, l'evento a quota più bassa
 * con il miglior candidato inutilizzato a quota più alta disponibile, per
 * alzare la quota totale verso il range consentito. Ritorna `false` se
 * nessuno scambio del genere è possibile (nessun candidato inutilizzato con
 * quota più alta di quella minima già in selezione).
 */
function trySwapToRaiseTotal(selected: BettingEvent[], unused: BettingEvent[]): boolean {
  const lowestIndex = selected.reduce(
    (worstIdx, e, idx, arr) => (e.quota < arr[worstIdx].quota ? idx : worstIdx),
    0
  );
  const candidateIndex = unused.findIndex((e) => e.quota > selected[lowestIndex].quota);
  if (candidateIndex === -1) return false;

  const [candidate] = unused.splice(candidateIndex, 1);
  unused.push(selected[lowestIndex]);
  selected[lowestIndex] = candidate;
  unused.sort((a, b) => b.affidabilita - a.affidabilita);
  return true;
}

/** Simmetrico a `trySwapToRaiseTotal`: abbassa la quota totale scambiando l'evento a quota più alta. */
function trySwapToLowerTotal(selected: BettingEvent[], unused: BettingEvent[]): boolean {
  const highestIndex = selected.reduce(
    (worstIdx, e, idx, arr) => (e.quota > arr[worstIdx].quota ? idx : worstIdx),
    0
  );
  const candidateIndex = unused.findIndex((e) => e.quota < selected[highestIndex].quota);
  if (candidateIndex === -1) return false;

  const [candidate] = unused.splice(candidateIndex, 1);
  unused.push(selected[highestIndex]);
  selected[highestIndex] = candidate;
  unused.sort((a, b) => b.affidabilita - a.affidabilita);
  return true;
}

/**
 * Seleziona, tra tutti gli eventi candidati (già filtrati per quota singola
 * ed affidabilità), un sottoinsieme di BETTING_MIN_EVENTS..BETTING_MAX_EVENTS
 * eventi la cui quota totale (prodotto delle quote) rientri nel range
 * [BETTING_MIN_TOTAL_ODDS, BETTING_MAX_TOTAL_ODDS], preferendo gli eventi
 * più affidabili. Usa una ricerca locale a scambi (bounded, deterministica):
 * parte dai N eventi più affidabili e "ripara" iterativamente la quota
 * totale aggiungendo/scambiando/rimuovendo eventi finché non rientra nel
 * range o si raggiunge il limite di iterazioni (schedina "best effort" con
 * la quota totale più vicina possibile al range, se il pool di eventi
 * disponibili non permette di rientrarci esattamente — es. troppo poche
 * partite affidabili nel weekend corrente).
 */
function selectEventsForTicket(candidates: BettingEvent[]): BettingEvent[] {
  const { bettingMinEvents: minEvents, bettingMaxEvents: maxEvents, bettingMinTotalOdds: minTotal, bettingMaxTotalOdds: maxTotal } =
    env;

  const sorted = [...candidates].sort((a, b) => b.affidabilita - a.affidabilita);
  if (sorted.length === 0) return [];

  if (sorted.length < minEvents) {
    logger.warn(
      `Schedina AI: solo ${sorted.length} eventi affidabili disponibili nel weekend corrente, meno del minimo richiesto (${minEvents})`
    );
  }

  const selected = sorted.slice(0, Math.min(minEvents, sorted.length));
  const unused = sorted.slice(selected.length);

  const MAX_ITERATIONS = 60;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const total = totalOddsOf(selected);
    if (total >= minTotal && total <= maxTotal) break;

    if (total < minTotal) {
      if (selected.length < maxEvents && unused.length > 0) {
        selected.push(unused.shift()!);
        continue;
      }
      if (trySwapToRaiseTotal(selected, unused)) continue;
      break; // Nessun modo per alzare ulteriormente la quota totale: best effort.
    }

    // total > maxTotal
    if (trySwapToLowerTotal(selected, unused)) continue;
    if (selected.length > minEvents) {
      const worstIndex = selected.reduce(
        (worstIdx, e, idx, arr) => (e.affidabilita < arr[worstIdx].affidabilita ? idx : worstIdx),
        0
      );
      const [removed] = selected.splice(worstIndex, 1);
      unused.push(removed);
      unused.sort((a, b) => b.affidabilita - a.affidabilita);
      continue;
    }
    break; // Nessun modo per abbassare ulteriormente la quota totale: best effort.
  }

  const finalTotal = totalOddsOf(selected);
  if (finalTotal < minTotal || finalTotal > maxTotal) {
    logger.warn(
      `Schedina AI: quota totale finale ${roundTo(finalTotal, 3)} fuori dal range richiesto [${minTotal}, ${maxTotal}] (pool di eventi affidabili insufficiente per questo weekend)`
    );
  }

  return selected;
}

/** Costruisce l'oggetto BettingTicket completo a partire dagli eventi selezionati. */
function buildTicketFromEvents(events: BettingEvent[], importoGiocato: number): BettingTicket {
  const quotaTotale = roundTo(totalOddsOf(events), 3);
  return {
    id: `ticket-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    quotaTotale,
    importoGiocato: roundTo(importoGiocato, 2),
    vincitaPotenziale: roundTo(importoGiocato * quotaTotale, 2),
    eventi: events,
    affidabilitaTotale: roundTo(average(events.map((e) => e.affidabilita)), 1),
  };
}

/**
 * Genera una singola schedina AI: 5-7 eventi ad alta affidabilità con quota
 * totale nel range target, a partire dalle partite realmente in programma
 * nella prossima giornata di tutti i campionati supportati.
 */
export async function generateBettingTicket(importoGiocato: number): Promise<BettingTicket> {
  if (!(importoGiocato > 0)) {
    throw new Error('L\'importo giocato deve essere un numero positivo.');
  }

  const candidateEvents = await collectCandidateEvents();
  const events = selectEventsForTicket(candidateEvents);

  if (events.length === 0) {
    throw new Error(
      'Nessuna partita abbastanza affidabile trovata al momento per generare una schedina sicura. Riprovare più tardi o quando saranno disponibili più partite in calendario.'
    );
  }

  return buildTicketFromEvents(events, importoGiocato);
}

export interface BettingPlanParams {
  importoGiocato: number;
  obiettivo: number;
  /** Numero di schedine (settimane) del piano. Se omesso, calcolato automaticamente in base a obiettivo/quotaMedia. */
  settimane?: number;
  /** Quota media attesa per schedina. Se omessa, usata la quota totale reale della prima schedina generata. */
  quotaMedia?: number;
}

/** Limite di sicurezza al numero di settimane calcolabili automaticamente, per evitare piani irrealisticamente lunghi. */
const MAX_AUTO_WEEKS = 52;

/**
 * Genera un piano di scommesse incrementali: una sequenza di schedine (una
 * per settimana) con importo giocato crescente, calcolato assumendo una
 * crescita composta "ottimistica" — cioè che ogni schedina vinca e il
 * capitale prodotto (stake × quota totale) diventi lo stake della settimana
 * successiva. Questa è una SIMULAZIONE di potenziale crescita, non una
 * previsione garantita: se anche una sola schedina non si realizza, il
 * piano reale si interrompe. La schedina di riferimento (composizione
 * eventi/mercati) è quella generata da `generateBettingTicket` con i dati
 * REALMENTE disponibili oggi per la prossima giornata; le settimane
 * successive riusano la stessa "qualità" statistica (stessa quota media)
 * come proiezione, dato che i provider gratuiti usati (vedi
 * providers/football-data.provider.ts, thesportsdb.provider.ts) espongono
 * solo la prossima giornata già calendarizzata e non le giornate future non
 * ancora annunciate: rieseguire l'endpoint /api/betting/plan più avanti nel
 * tempo genererà schedine con le partite realmente in programma quella
 * settimana.
 */
export async function generateBettingPlan(params: BettingPlanParams): Promise<BettingPlan> {
  if (!(params.importoGiocato > 0)) {
    throw new Error('L\'importo giocato deve essere un numero positivo.');
  }
  if (!(params.obiettivo > params.importoGiocato)) {
    throw new Error("L'obiettivo deve essere maggiore dell'importo giocato iniziale.");
  }

  const baseTicket = await generateBettingTicket(params.importoGiocato);
  const quotaMedia = params.quotaMedia && params.quotaMedia > 1 ? params.quotaMedia : baseTicket.quotaTotale;

  const settimane =
    params.settimane ??
    Math.min(
      MAX_AUTO_WEEKS,
      Math.max(1, Math.ceil(Math.log(params.obiettivo / params.importoGiocato) / Math.log(quotaMedia)))
    );

  const tickets: BettingTicket[] = [];
  let capitale = params.importoGiocato;
  for (let week = 1; week <= settimane; week++) {
    const stake = roundTo(capitale, 2);
    const vincitaPotenziale = roundTo(stake * quotaMedia, 2);
    tickets.push({
      ...baseTicket,
      id: `${baseTicket.id}-settimana${week}`,
      importoGiocato: stake,
      quotaTotale: roundTo(quotaMedia, 3),
      vincitaPotenziale,
    });
    capitale = vincitaPotenziale;
  }

  return {
    obiettivo: params.obiettivo,
    quotaMedia: roundTo(quotaMedia, 3),
    tickets,
  };
}
