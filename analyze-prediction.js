#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

// Seasons with full data (excluding 2022/2023 partial and 2024/2025 incomplete)
const FULL_SEASONS = [
  '2023-2024',
  '2021-2022',
  '2020-2021',
  '2018-2019',
  '2017-2018',
  '2016-2017',
  '2015-2016',
  '2014-2015',
  '2013-2014',
  '2012-2013'
];

function loadSeason(seasonFile) {
  const filePath = path.join(__dirname, 'data', 'historical', `2bundesliga-${seasonFile}.json`);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function calculateStandings(matches, upToMatchday = null) {
  const standings = {};

  for (const match of matches) {
    if (match.match_status !== 'Finished') continue;

    const round = parseInt(match.match_round);
    if (isNaN(round)) continue;
    if (upToMatchday !== null && round > upToMatchday) continue;

    const homeTeam = match.match_hometeam_name;
    const awayTeam = match.match_awayteam_name;
    const homeScore = parseInt(match.match_hometeam_score);
    const awayScore = parseInt(match.match_awayteam_score);

    if (isNaN(homeScore) || isNaN(awayScore)) continue;

    // Initialize teams
    if (!standings[homeTeam]) {
      standings[homeTeam] = { played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0 };
    }
    if (!standings[awayTeam]) {
      standings[awayTeam] = { played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0 };
    }

    // Update stats
    standings[homeTeam].played++;
    standings[awayTeam].played++;
    standings[homeTeam].gf += homeScore;
    standings[homeTeam].ga += awayScore;
    standings[awayTeam].gf += awayScore;
    standings[awayTeam].ga += homeScore;

    if (homeScore > awayScore) {
      standings[homeTeam].won++;
      standings[homeTeam].points += 3;
      standings[awayTeam].lost++;
    } else if (awayScore > homeScore) {
      standings[awayTeam].won++;
      standings[awayTeam].points += 3;
      standings[homeTeam].lost++;
    } else {
      standings[homeTeam].drawn++;
      standings[awayTeam].drawn++;
      standings[homeTeam].points += 1;
      standings[awayTeam].points += 1;
    }
  }

  // Sort by points, then goal difference, then goals for
  const sorted = Object.entries(standings)
    .map(([team, stats]) => ({ team, ...stats, gd: stats.gf - stats.ga }))
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.gd !== a.gd) return b.gd - a.gd;
      return b.gf - a.gf;
    });

  return sorted;
}

function getRankings(standings) {
  const rankings = {};
  standings.forEach((team, index) => {
    rankings[team.team] = index + 1;
  });
  return rankings;
}

function spearmanCorrelation(rank1, rank2, teams) {
  let sumD2 = 0;
  let n = 0;

  for (const team of teams) {
    if (rank1[team] !== undefined && rank2[team] !== undefined) {
      const d = rank1[team] - rank2[team];
      sumD2 += d * d;
      n++;
    }
  }

  if (n < 2) return null;
  return 1 - (6 * sumD2) / (n * (n * n - 1));
}

function calculateMetrics(intermediateRanks, finalRanks, teams) {
  let exactMatches = 0;
  let within1 = 0;
  let within2 = 0;
  let within3 = 0;
  let totalDiff = 0;
  let n = 0;

  for (const team of teams) {
    if (intermediateRanks[team] !== undefined && finalRanks[team] !== undefined) {
      const diff = Math.abs(intermediateRanks[team] - finalRanks[team]);
      totalDiff += diff;
      n++;

      if (diff === 0) exactMatches++;
      if (diff <= 1) within1++;
      if (diff <= 2) within2++;
      if (diff <= 3) within3++;
    }
  }

  return {
    exactMatchPct: (exactMatches / n) * 100,
    within1Pct: (within1 / n) * 100,
    within2Pct: (within2 / n) * 100,
    within3Pct: (within3 / n) * 100,
    avgDiff: totalDiff / n,
    n
  };
}

function mean(arr) {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function stdDev(arr) {
  const m = mean(arr);
  return Math.sqrt(arr.reduce((sum, x) => sum + Math.pow(x - m, 2), 0) / arr.length);
}

function confidenceInterval(arr, confidence = 0.95) {
  const n = arr.length;
  const m = mean(arr);
  const s = stdDev(arr);
  const z = 1.96; // 95% CI
  const margin = z * (s / Math.sqrt(n));
  return { mean: m, lower: m - margin, upper: m + margin, stdDev: s };
}

function main() {
  console.log('🔍 Analyzing matchday prediction accuracy for 2. Bundesliga\n');
  console.log('Loading seasons with complete data...\n');

  const seasonData = [];

  for (const season of FULL_SEASONS) {
    const matches = loadSeason(season);
    if (!matches || matches.error) {
      console.log(`  ⚠️  ${season}: skipped (no data)`);
      continue;
    }

    // Find max matchday
    const maxMatchday = Math.max(...matches
      .filter(m => m.match_status === 'Finished')
      .map(m => parseInt(m.match_round))
      .filter(r => !isNaN(r))
    );

    if (maxMatchday < 30) {
      console.log(`  ⚠️  ${season}: skipped (only ${maxMatchday} matchdays)`);
      continue;
    }

    console.log(`  ✅ ${season}: ${maxMatchday} matchdays`);
    seasonData.push({ season, matches, maxMatchday });
  }

  console.log(`\nAnalyzing ${seasonData.length} complete seasons...\n`);

  // Analyze each matchday from 4 to 34
  const matchdayStats = {};

  for (let md = 4; md <= 34; md++) {
    matchdayStats[md] = {
      correlations: [],
      exactMatchPcts: [],
      within1Pcts: [],
      within2Pcts: [],
      within3Pcts: [],
      avgDiffs: []
    };
  }

  for (const { season, matches, maxMatchday } of seasonData) {
    // Calculate final standings
    const finalStandings = calculateStandings(matches);
    const finalRanks = getRankings(finalStandings);
    const teams = finalStandings.map(t => t.team);

    for (let md = 4; md <= Math.min(34, maxMatchday); md++) {
      const intermediateStandings = calculateStandings(matches, md);
      const intermediateRanks = getRankings(intermediateStandings);

      const correlation = spearmanCorrelation(intermediateRanks, finalRanks, teams);
      const metrics = calculateMetrics(intermediateRanks, finalRanks, teams);

      if (correlation !== null) {
        matchdayStats[md].correlations.push(correlation);
        matchdayStats[md].exactMatchPcts.push(metrics.exactMatchPct);
        matchdayStats[md].within1Pcts.push(metrics.within1Pct);
        matchdayStats[md].within2Pcts.push(metrics.within2Pct);
        matchdayStats[md].within3Pcts.push(metrics.within3Pct);
        matchdayStats[md].avgDiffs.push(metrics.avgDiff);
      }
    }
  }

  // Output results
  console.log('━'.repeat(100));
  console.log('\n📊 PREDICTION ACCURACY BY MATCHDAY\n');
  console.log('MD   Spearman ρ      95% CI          Exact Match    Within ±1     Within ±2     Avg Pos Diff');
  console.log('─'.repeat(100));

  for (let md = 4; md <= 34; md++) {
    const stats = matchdayStats[md];
    if (stats.correlations.length === 0) continue;

    const corrCI = confidenceInterval(stats.correlations);
    const exactCI = confidenceInterval(stats.exactMatchPcts);
    const within2CI = confidenceInterval(stats.within2Pcts);
    const avgDiffCI = confidenceInterval(stats.avgDiffs);

    const highlight = corrCI.mean >= 0.9 ? '🎯' : corrCI.mean >= 0.8 ? '✅' : corrCI.mean >= 0.7 ? '📈' : '  ';

    console.log(
      `${md.toString().padStart(2)} ${highlight} ` +
      `${corrCI.mean.toFixed(3).padStart(6)} ` +
      `[${corrCI.lower.toFixed(3)}, ${corrCI.upper.toFixed(3)}]`.padStart(18) +
      `${exactCI.mean.toFixed(1).padStart(10)}%` +
      `${confidenceInterval(stats.within1Pcts).mean.toFixed(1).padStart(12)}%` +
      `${within2CI.mean.toFixed(1).padStart(12)}%` +
      `${avgDiffCI.mean.toFixed(2).padStart(12)}`
    );
  }

  // Find key milestones
  console.log('\n━'.repeat(100));
  console.log('\n🎯 KEY MILESTONES:\n');

  const milestones = [
    { threshold: 0.7, label: 'ρ ≥ 0.70 (moderate-strong)' },
    { threshold: 0.8, label: 'ρ ≥ 0.80 (strong)' },
    { threshold: 0.9, label: 'ρ ≥ 0.90 (very strong)' },
    { threshold: 0.95, label: 'ρ ≥ 0.95 (near-perfect)' }
  ];

  for (const { threshold, label } of milestones) {
    for (let md = 4; md <= 34; md++) {
      const stats = matchdayStats[md];
      if (stats.correlations.length === 0) continue;

      const corrMean = mean(stats.correlations);
      if (corrMean >= threshold) {
        const ci = confidenceInterval(stats.correlations);
        console.log(`   Matchday ${md.toString().padStart(2)}: First to reach ${label}`);
        console.log(`              ρ = ${corrMean.toFixed(3)} [${ci.lower.toFixed(3)}, ${ci.upper.toFixed(3)}]`);
        console.log(`              ${mean(stats.exactMatchPcts).toFixed(1)}% exact, ${mean(stats.within2Pcts).toFixed(1)}% within ±2 positions\n`);
        break;
      }
    }
  }

  // Top 3 / Relegation prediction accuracy
  console.log('━'.repeat(100));
  console.log('\n🏆 PROMOTION & RELEGATION ZONE PREDICTION:\n');

  console.log('MD    Top 2 Correct    Top 3 Correct    Bottom 3 Correct');
  console.log('─'.repeat(60));

  for (let md = 4; md <= 34; md += 2) {
    const stats = matchdayStats[md];
    if (stats.correlations.length === 0) continue;

    // Recalculate zone-specific accuracy
    let top2Correct = 0, top3Correct = 0, bottom3Correct = 0;
    let totalSeasons = 0;

    for (const { season, matches, maxMatchday } of seasonData) {
      if (md > maxMatchday) continue;

      const finalStandings = calculateStandings(matches);
      const intermediateStandings = calculateStandings(matches, md);

      const finalTop2 = new Set(finalStandings.slice(0, 2).map(t => t.team));
      const finalTop3 = new Set(finalStandings.slice(0, 3).map(t => t.team));
      const finalBottom3 = new Set(finalStandings.slice(-3).map(t => t.team));

      const intTop2 = new Set(intermediateStandings.slice(0, 2).map(t => t.team));
      const intTop3 = new Set(intermediateStandings.slice(0, 3).map(t => t.team));
      const intBottom3 = new Set(intermediateStandings.slice(-3).map(t => t.team));

      const top2Match = [...finalTop2].filter(t => intTop2.has(t)).length;
      const top3Match = [...finalTop3].filter(t => intTop3.has(t)).length;
      const bottom3Match = [...finalBottom3].filter(t => intBottom3.has(t)).length;

      top2Correct += top2Match / 2;
      top3Correct += top3Match / 3;
      bottom3Correct += bottom3Match / 3;
      totalSeasons++;
    }

    if (totalSeasons > 0) {
      console.log(
        `${md.toString().padStart(2)}    ` +
        `${(top2Correct / totalSeasons * 100).toFixed(1)}%`.padStart(10) +
        `${(top3Correct / totalSeasons * 100).toFixed(1)}%`.padStart(17) +
        `${(bottom3Correct / totalSeasons * 100).toFixed(1)}%`.padStart(19)
      );
    }
  }

  console.log('\n━'.repeat(100));
  console.log('\n📈 INTERPRETATION GUIDE:\n');
  console.log('   Spearman ρ: Rank correlation coefficient (-1 to 1)');
  console.log('   - 0.9+  : Very strong - standings highly predictive');
  console.log('   - 0.8+  : Strong - standings reliably predictive');
  console.log('   - 0.7+  : Moderate - standings somewhat predictive');
  console.log('   - <0.7  : Weak - too early to predict reliably\n');
  console.log('   95% CI: Confidence interval across all analyzed seasons');
  console.log('   Exact Match: % of teams finishing in their predicted position');
  console.log('   Within ±2: % of teams finishing within 2 positions of prediction\n');
}

main();
