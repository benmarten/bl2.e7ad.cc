#!/usr/bin/env node

const https = require('https');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const API_KEY = process.env.API_KEY;
const BASE_URL = 'https://apiv3.apifootball.com';

// 2. Bundesliga league_id = 171
const LEAGUE_ID = '171';
const SEASONS = [
  { name: '2024/2025', from: '2024-08-01', to: '2025-05-31' },
  { name: '2023/2024', from: '2023-08-01', to: '2024-05-31' },
  { name: '2022/2023', from: '2022-08-01', to: '2023-05-31' },
  { name: '2021/2022', from: '2021-08-01', to: '2022-05-31' },
  { name: '2020/2021', from: '2020-08-01', to: '2021-05-31' },
  { name: '2018/2019', from: '2018-08-01', to: '2019-05-31' },
  { name: '2017/2018', from: '2017-08-01', to: '2018-05-31' },
  { name: '2016/2017', from: '2016-08-01', to: '2017-05-31' },
  { name: '2015/2016', from: '2015-08-01', to: '2016-05-31' },
  { name: '2014/2015', from: '2014-08-01', to: '2015-05-31' },
  { name: '2013/2014', from: '2013-08-01', to: '2014-05-31' },
  { name: '2012/2013', from: '2012-08-01', to: '2013-05-31' }
];

function apiRequest(params) {
  return new Promise((resolve, reject) => {
    const queryParams = new URLSearchParams({
      APIkey: API_KEY,
      ...params
    });

    const url = `${BASE_URL}/?${queryParams}`;

    https.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

function parseMinute(timeStr) {
  if (!timeStr) return null;
  const match = timeStr.match(/^(\d+)(?:\+(\d+))?/);
  if (!match) return null;
  const minute = parseInt(match[1]);
  const added = match[2] ? parseInt(match[2]) : 0;
  return minute + added;
}

function getResult(homeScore, awayScore) {
  if (homeScore > awayScore) return 'H'; // Home win
  if (awayScore > homeScore) return 'A'; // Away win
  return 'D'; // Draw
}

function analyzeMatch(match) {
  const homeTeam = match.match_hometeam_name;
  const awayTeam = match.match_awayteam_name;

  if (!match.goalscorer || !Array.isArray(match.goalscorer) || match.goalscorer.length === 0) {
    return null; // No goals
  }

  // Parse all goals
  const goals = [];
  for (const goal of match.goalscorer) {
    const minute = parseMinute(goal.time);
    if (minute === null) continue;

    const scoreParts = goal.score.split('-').map(s => parseInt(s.trim()));
    goals.push({
      minute,
      scoreAfter: { home: scoreParts[0], away: scoreParts[1] }
    });
  }

  goals.sort((a, b) => a.minute - b.minute);

  // Find last goal before 90' and check if there are goals after 90'
  const stoppageGoals = goals.filter(g => g.minute >= 90);
  if (stoppageGoals.length === 0) {
    return null; // No stoppage time goals
  }

  // Score before stoppage time (at 89:59)
  let scoreBefore = { home: 0, away: 0 };
  for (const goal of goals) {
    if (goal.minute >= 90) break;
    scoreBefore = goal.scoreAfter;
  }

  // Final score
  const finalScore = goals[goals.length - 1].scoreAfter;

  // Check if result changed
  const resultBefore = getResult(scoreBefore.home, scoreBefore.away);
  const resultAfter = getResult(finalScore.home, finalScore.away);

  if (resultBefore === resultAfter) {
    return null; // No result change
  }

  return {
    match: `${homeTeam} ${finalScore.home}:${finalScore.away} ${awayTeam}`,
    homeTeam,
    awayTeam,
    scoreBefore: `${scoreBefore.home}:${scoreBefore.away}`,
    scoreAfter: `${finalScore.home}:${finalScore.away}`,
    resultBefore,
    resultAfter,
    stoppageGoals
  };
}

function getResultLabel(result) {
  if (result === 'H') return 'Heimsieg';
  if (result === 'A') return 'Auswärtssieg';
  return 'Unentschieden';
}

async function main() {
  const forceRefresh = process.argv.includes('--refresh');
  const singleSeason = process.argv.find(arg => arg.match(/^\d{4}\/\d{4}$/));

  const seasonsToAnalyze = singleSeason
    ? SEASONS.filter(s => s.name === singleSeason)
    : SEASONS;

  if (singleSeason && seasonsToAnalyze.length === 0) {
    console.error(`❌ Saison ${singleSeason} nicht gefunden`);
    return;
  }

  console.log(`🔍 Analysiere 2. Bundesliga - ${seasonsToAnalyze.map(s => s.name).join(', ')}\n`);

  let allMatches = [];

  // Load data for each season
  for (const season of seasonsToAnalyze) {
    const cacheFile = path.join(__dirname, 'data', 'historical', `2bundesliga-${season.name.replace('/', '-')}.json`);

    let matches;
    if (!forceRefresh && fs.existsSync(cacheFile)) {
      console.log(`📦 Lade ${season.name} aus Cache...`);
      matches = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } else {
      console.log(`🌐 Lade ${season.name} von API...`);
      matches = await apiRequest({
        action: 'get_events',
        league_id: LEAGUE_ID,
        from: season.from,
        to: season.to
      });

      if (!matches || matches.error) {
        console.error(`❌ Fehler bei ${season.name}:`, matches?.error || 'Unbekannter Fehler');
        continue;
      }

      fs.writeFileSync(cacheFile, JSON.stringify(matches, null, 2));
      console.log(`💾 ${season.name} gespeichert`);
    }

    allMatches = allMatches.concat(matches.map(m => ({ ...m, season: season.name })));
  }

  console.log('');

  const finishedMatches = allMatches.filter(m => m.match_status === 'Finished');
  const changedResults = [];
  const teamStats = {};

  for (const match of finishedMatches) {
    const analysis = analyzeMatch(match);
    if (analysis) {
      changedResults.push(analysis);

      // Calculate point changes
      const pointsBefore = { H: 3, D: 1, A: 0 };
      const homePointsBefore = pointsBefore[analysis.resultBefore === 'H' ? 'H' : analysis.resultBefore === 'D' ? 'D' : 'A'];
      const awayPointsBefore = pointsBefore[analysis.resultBefore === 'A' ? 'H' : analysis.resultBefore === 'D' ? 'D' : 'A'];

      const homePointsAfter = pointsBefore[analysis.resultAfter === 'H' ? 'H' : analysis.resultAfter === 'D' ? 'D' : 'A'];
      const awayPointsAfter = pointsBefore[analysis.resultAfter === 'A' ? 'H' : analysis.resultAfter === 'D' ? 'D' : 'A'];

      // Initialize teams
      if (!teamStats[analysis.homeTeam]) {
        teamStats[analysis.homeTeam] = { negative: 0, positive: 0, neutral: 0 };
      }
      if (!teamStats[analysis.awayTeam]) {
        teamStats[analysis.awayTeam] = { negative: 0, positive: 0, neutral: 0 };
      }

      // Track changes
      const homeChange = homePointsAfter - homePointsBefore;
      const awayChange = awayPointsAfter - awayPointsBefore;

      if (homeChange < 0) teamStats[analysis.homeTeam].negative++;
      else if (homeChange > 0) teamStats[analysis.homeTeam].positive++;

      if (awayChange < 0) teamStats[analysis.awayTeam].negative++;
      else if (awayChange > 0) teamStats[analysis.awayTeam].positive++;
    }
  }

  console.log(`📊 ERGEBNIS:\n`);
  console.log(`   Analysierte Saisons: ${seasonsToAnalyze.length}`);
  console.log(`   Gespielte Spiele: ${finishedMatches.length}`);
  console.log(`   Punkterelevante Ergebnisänderungen in Nachspielzeit: ${changedResults.length}`);
  console.log(`   Prozentsatz: ${(changedResults.length / finishedMatches.length * 100).toFixed(1)}%`);
  console.log(`   Erwartungswert pro Team pro Saison: ${(changedResults.length / Object.keys(teamStats).length / seasonsToAnalyze.length).toFixed(2)}\n`);

  // Team Statistics
  console.log('━'.repeat(80));
  console.log('\n⚠️  TEAMS MIT PUNKTVERLUSTEN IN DER NACHSPIELZEIT:\n');

  const teamList = Object.entries(teamStats)
    .map(([team, stats]) => ({ team, ...stats }))
    .sort((a, b) => b.negative - a.negative || a.team.localeCompare(b.team));

  console.log('Rang  Team                        Punkte verloren  Punkte gewonnen  Bilanz');
  console.log('─'.repeat(80));

  for (let i = 0; i < teamList.length; i++) {
    const team = teamList[i];
    const balance = team.positive - team.negative;
    const balanceStr = balance > 0 ? `+${balance}` : `${balance}`;
    const balanceColor = balance < 0 ? '❌' : balance > 0 ? '✅' : '➖';

    console.log(
      `${(i + 1).toString().padStart(2)}    ${team.team.padEnd(28)}${team.negative.toString().padStart(8)}          ${team.positive.toString().padStart(8)}          ${balanceColor} ${balanceStr.padStart(3)}`
    );
  }

  // Statistical analysis
  const avgNegative = teamList.reduce((sum, t) => sum + t.negative, 0) / teamList.length;
  const stdDev = Math.sqrt(teamList.reduce((sum, t) => sum + Math.pow(t.negative - avgNegative, 2), 0) / teamList.length);

  console.log('\n━'.repeat(80));
  console.log('\n📈 STATISTISCHE AUSWERTUNG:\n');
  console.log(`   Durchschnittliche Punktverluste pro Team: ${avgNegative.toFixed(2)}`);
  console.log(`   Standardabweichung: ${stdDev.toFixed(2)}`);
  console.log(`   Teams mit überdurchschnittlichen Verlusten (>avg): ${teamList.filter(t => t.negative > avgNegative).length}`);

  // Highlight Karlsruhe
  const karlsruhe = teamList.find(t => t.team.includes('Karlsruhe'));
  if (karlsruhe) {
    console.log('\n━'.repeat(80));
    console.log('\n🔍 KARLSRUHE ANALYSE:\n');
    console.log(`   Punkte in Nachspielzeit verloren: ${karlsruhe.negative}x`);
    console.log(`   Punkte in Nachspielzeit gewonnen: ${karlsruhe.positive}x`);
    console.log(`   Bilanz: ${karlsruhe.positive - karlsruhe.negative}`);

    const rank = teamList.findIndex(t => t.team.includes('Karlsruhe')) + 1;
    const worstTeam = teamList[0].negative;

    // Z-Score berechnen
    const zScore = (karlsruhe.negative - avgNegative) / stdDev;
    console.log(`   Z-Score: ${zScore.toFixed(2)} (Abweichung vom Durchschnitt in Standardabweichungen)`);

    if (Math.abs(zScore) > 2) {
      console.log(`   📊 STATISTISCH SIGNIFIKANT! (|z| > 2, p < 0.05)`);
      console.log(`   ⚠️  Karlsruhe ist ein OUTLIER!`);
    } else if (Math.abs(zScore) > 1) {
      console.log(`   📊 Überdurchschnittlich, aber nicht signifikant (|z| > 1)`);
      console.log(`   ⚠️  Tendenz zum Pech, aber noch im normalen Bereich`);
    } else {
      console.log(`   📊 NICHT signifikant - liegt im normalen Bereich`);
      console.log(`   ✅ Karlsruhe hat normales statistisches Rauschen`);
    }

    console.log(`\n   Rang ${rank} von ${teamList.length} Teams bei Punktverlusten`);
    if (rank === 1) {
      console.log(`   ⚠️  Meiste Punktverluste in der Liga!`);
    } else if (karlsruhe.negative === worstTeam) {
      console.log(`   ⚠️  Teilt sich Platz 1 mit ${teamList.filter(t => t.negative === worstTeam).map(t => t.team).join(', ')}`);
    } else {
      console.log(`   ${worstTeam - karlsruhe.negative} Verluste weniger als Spitzenreiter (${teamList[0].team})`);
    }
  }

  // Show details only if requested
  if (process.argv.includes('--details') && changedResults.length > 0) {
    console.log('\n━'.repeat(80));
    console.log('\n🎭 ALLE SPIELE MIT PUNKTERELEVANTER ERGEBNISÄNDERUNG:\n');

    for (let i = 0; i < changedResults.length; i++) {
      const game = changedResults[i];
      const homeChange = game.resultAfter === 'H' ? '+' : game.resultAfter === 'D' && game.resultBefore === 'H' ? '-' : game.resultBefore === 'D' && game.resultAfter === 'A' ? '-' : game.resultBefore === 'A' && game.resultAfter === 'D' ? '+' : '?';
      const awayChange = game.resultAfter === 'A' ? '+' : game.resultAfter === 'D' && game.resultBefore === 'A' ? '-' : game.resultBefore === 'D' && game.resultAfter === 'H' ? '-' : game.resultBefore === 'H' && game.resultAfter === 'D' ? '+' : '?';

      console.log(`${i + 1}. ${game.match} ${homeChange === '-' || awayChange === '-' ? '⚠️' : ''}`);
      console.log(`   89:59 → ${game.scoreBefore} (${getResultLabel(game.resultBefore)})`);
      console.log(`   90+   → ${game.scoreAfter} (${getResultLabel(game.resultAfter)})`);
      console.log('');
    }
  } else if (!process.argv.includes('--details')) {
    console.log('\n💡 Tipp: Nutze --details um alle Spiele im Detail zu sehen');
  }
}

main().catch(console.error);
