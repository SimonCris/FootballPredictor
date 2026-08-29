import { Routes } from '@angular/router';
import { BettingPlanComponent } from './features/betting-plan/betting-plan.component';
import { BettingTicketComponent } from './features/betting-ticket/betting-ticket.component';
import { HomeComponent } from './features/home/home.component';
import { TopPredictionsComponent } from './features/top-predictions/top-predictions.component';

export const routes: Routes = [
  { path: '', component: HomeComponent },
  { path: 'top-predictions', component: TopPredictionsComponent },
  { path: 'betting-ticket', component: BettingTicketComponent },
  { path: 'betting-plan', component: BettingPlanComponent },
  { path: '**', redirectTo: '' },
];
