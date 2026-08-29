/**
 * Pagina "Piano incrementale": form di configurazione (importo giocato,
 * obiettivo finale, quota media opzionale, numero di settimane opzionale) e
 * tabella riassuntiva delle schedine settimanali generate da BettingService.
 * Vedi commenti in betting-ai.service.ts (backend) per i limiti onesti di
 * questa proiezione: solo la settimana 1 usa partite realmente recuperate
 * dai provider gratuiti, le settimane successive sono una proiezione
 * ottimistica (si assume che ogni schedina precedente vinca).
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
import { BettingPlan } from '../../core/models/betting.model';
import { BettingService } from '../../core/services/betting.service';

/** Riga della tabella: una schedina del piano con il numero di settimana e il capitale progressivo. */
interface PlanRow {
  settimana: number;
  quotaTotale: number;
  importoGiocato: number;
  vincitaPotenziale: number;
  affidabilitaTotale: number;
}

@Component({
  selector: 'app-betting-plan',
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
  templateUrl: './betting-plan.component.html',
  styleUrl: './betting-plan.component.scss',
})
export class BettingPlanComponent {
  importoGiocato = 10;
  obiettivo = 1000;
  quotaMedia: number | null = null;
  settimane: number | null = null;

  plan: BettingPlan | null = null;
  rows: PlanRow[] = [];
  loading = false;
  errorMessage: string | null = null;

  readonly displayedColumns = [
    'settimana',
    'quotaTotale',
    'importoGiocato',
    'vincitaPotenziale',
    'affidabilitaTotale',
  ];

  constructor(
    private readonly bettingService: BettingService,
    private readonly snackBar: MatSnackBar
  ) {}

  generate(): void {
    if (!this.importoGiocato || this.importoGiocato <= 0) {
      this.snackBar.open('Inserisci un importo giocato valido (> 0).', 'Chiudi', { duration: 3000 });
      return;
    }
    if (!this.obiettivo || this.obiettivo <= this.importoGiocato) {
      this.snackBar.open("L'obiettivo deve essere maggiore dell'importo giocato.", 'Chiudi', {
        duration: 3000,
      });
      return;
    }

    this.loading = true;
    this.errorMessage = null;
    this.bettingService
      .getPlan(
        {
          importoGiocato: this.importoGiocato,
          obiettivo: this.obiettivo,
          settimane: this.settimane ?? undefined,
          quotaMedia: this.quotaMedia ?? undefined,
        },
        true
      )
      .subscribe({
        next: (plan) => {
          this.plan = plan;
          this.rows = plan.tickets.map((ticket, index) => ({
            settimana: index + 1,
            quotaTotale: ticket.quotaTotale,
            importoGiocato: ticket.importoGiocato,
            vincitaPotenziale: ticket.vincitaPotenziale,
            affidabilitaTotale: ticket.affidabilitaTotale,
          }));
          this.loading = false;
        },
        error: (err) => {
          this.loading = false;
          this.plan = null;
          this.rows = [];
          this.errorMessage =
            err?.error?.error ?? 'Impossibile generare il piano al momento. Riprova più tardi.';
        },
      });
  }
}
