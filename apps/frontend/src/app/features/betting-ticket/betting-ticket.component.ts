/**
 * Pagina "Schedina AI": genera una singola schedina (5-7 eventi, mercati
 * sicuri, quota totale target 4.00-5.00) tramite BettingService, mostra la
 * tabella degli eventi selezionati e il riepilogo (quota totale, importo
 * giocato, vincita potenziale, affidabilità totale).
 */
import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTableModule } from '@angular/material/table';
import { MatToolbarModule } from '@angular/material/toolbar';
import { RouterLink } from '@angular/router';
import { BettingTicket } from '../../core/models/betting.model';
import { BettingService } from '../../core/services/betting.service';

@Component({
  selector: 'app-betting-ticket',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    MatToolbarModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatTableModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
  ],
  templateUrl: './betting-ticket.component.html',
  styleUrl: './betting-ticket.component.scss',
})
export class BettingTicketComponent {
  /** Importo giocato configurabile dall'utente (default 10€, come da form). */
  importoGiocato = 10;

  ticket: BettingTicket | null = null;
  loading = false;
  errorMessage: string | null = null;

  readonly displayedColumns = [
    'campionato',
    'partita',
    'mercato',
    'giocata',
    'quota',
    'affidabilita',
  ];

  constructor(
    private readonly bettingService: BettingService,
    private readonly snackBar: MatSnackBar
  ) {}

  generate(): void {
    if (!this.importoGiocato || this.importoGiocato <= 0) {
      this.snackBar.open('Inserisci un importo giocato valido (> 0).', 'Chiudi', {
        duration: 3000,
      });
      return;
    }

    this.loading = true;
    this.errorMessage = null;
    // forceRefresh: true perché la generazione della schedina include una
    // componente di ricerca locale sugli eventi disponibili; l'utente che
    // preme di nuovo "Genera" si aspetta un tentativo fresco, non la cache.
    this.bettingService.getTicket(this.importoGiocato, true).subscribe({
      next: (ticket) => {
        this.ticket = ticket;
        this.loading = false;
      },
      error: (err) => {
        this.loading = false;
        this.ticket = null;
        this.errorMessage =
          err?.error?.error ?? 'Impossibile generare la schedina AI al momento. Riprova più tardi.';
      },
    });
  }
}
