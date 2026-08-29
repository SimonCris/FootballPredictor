/**
 * Servizio HTTP per il modulo "Schedina AI".
 * Chiama i due endpoint del backend (services/betting-ai.service.ts):
 *  - GET /api/betting/ticket -> una singola schedina
 *  - GET /api/betting/plan   -> un piano di scommesse incrementali
 * Segue la stessa convenzione di caching lato FE di ApiService (sessionStorage
 * via CacheService), con chiave di cache che include i parametri della
 * richiesta così configurazioni diverse non si sovrascrivono a vicenda.
 */
import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { BettingPlan, BettingPlanRequest, BettingTicket } from '../models/betting.model';
import { CacheService } from './cache.service';

@Injectable({ providedIn: 'root' })
export class BettingService {
  private readonly baseUrl = environment.apiBaseUrl;

  constructor(
    private readonly http: HttpClient,
    private readonly cache: CacheService
  ) {}

  /**
   * Genera una schedina AI singola per l'importo giocato indicato.
   * @param forceRefresh se `true` rigenera la schedina ignorando la cache
   * (utile perché la generazione include una componente di ricerca locale
   * che può produrre selezioni leggermente diverse a ogni chiamata fresca).
   */
  getTicket(importoGiocato: number, forceRefresh = false): Observable<BettingTicket> {
    const key = `betting:ticket:${importoGiocato}`;
    if (forceRefresh) {
      this.cache.invalidate(key);
    }
    return this.cache.getOrFetch(key, environment.cacheTtlMs.betting, () =>
      this.http.get<BettingTicket>(`${this.baseUrl}/betting/ticket`, {
        params: { importoGiocato: importoGiocato.toString() },
      })
    );
  }

  /** Genera un piano di scommesse incrementali in base ai parametri forniti dall'utente. */
  getPlan(request: BettingPlanRequest, forceRefresh = false): Observable<BettingPlan> {
    const key = `betting:plan:${request.importoGiocato}:${request.obiettivo}:${request.settimane ?? 'auto'}:${request.quotaMedia ?? 'auto'}`;
    if (forceRefresh) {
      this.cache.invalidate(key);
    }

    const params: Record<string, string> = {
      importoGiocato: request.importoGiocato.toString(),
      obiettivo: request.obiettivo.toString(),
    };
    if (request.settimane !== undefined) {
      params['settimane'] = request.settimane.toString();
    }
    if (request.quotaMedia !== undefined) {
      params['quotaMedia'] = request.quotaMedia.toString();
    }

    return this.cache.getOrFetch(key, environment.cacheTtlMs.betting, () =>
      this.http.get<BettingPlan>(`${this.baseUrl}/betting/plan`, { params })
    );
  }
}
