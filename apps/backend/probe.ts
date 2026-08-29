import { computePrediction } from './src/services/prediction.service';
import { fairOdds } from './src/services/markets.service';
import { Match, TeamForm } from './src/types/domain';

function buildForm(overrides: Partial<TeamForm> = {}): TeamForm {
  return {
    teamId: 'team',
    lastResults: ['W', 'W', 'D', 'W', 'L'],
    goalsScoredAvg: 1.8,
    goalsConcededAvg: 0.9,
    ...overrides,
  };
}

function buildMatch(index: number): Match {
  return {
    id: `m-${index}`,
    leagueCode: 'SA',
    utcDate: new Date().toISOString(),
    status: 'SCHEDULED',
    homeTeam: { id: `h${index}`, name: `H${index}` },
    awayTeam: { id: `a${index}`, name: `A${index}` },
    source: 'test',
  };
}

for (let i = 0; i < 7; i++) {
  const homeGoals = 1.1 + i * 0.05;
  const match = buildMatch(i);
  const prediction = computePrediction({
    match,
    homeForm: buildForm({ teamId: match.homeTeam.id, goalsScoredAvg: homeGoals, goalsConcededAvg: 1.1 }),
    awayForm: buildForm({
      teamId: match.awayTeam.id,
      lastResults: ['L', 'D', 'L', 'D', 'L'],
      goalsScoredAvg: 1.0,
      goalsConcededAvg: 1.2,
    }),
    headToHead: { totalMatches: 3, homeWins: 1, draws: 1, awayWins: 1 },
  });
  const dc = Math.max(prediction.doubleChance.oneOrDraw, prediction.doubleChance.drawOrTwo);
  console.log(i, 'homeGoals', homeGoals, 'DC%', dc, 'quota', fairOdds(dc), 'confidence', prediction.confidence);
}
