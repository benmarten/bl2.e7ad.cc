#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { TEAM_NAME_ALIASES } = require('./team-aliases');
const { loadModelConfig } = require('./model-config');

const TABLE_PATH = process.env.TABLE_PATH || path.join(__dirname, 'data', 'current-season', 'current-table.json');
const FIXTURES_PATH = process.env.FIXTURES_PATH || path.join(__dirname, 'data', 'current-season', 'fixtures-remaining.openligadb.json');
const ALL_FIXTURES_PATH = process.env.ALL_FIXTURES_PATH || path.join(__dirname, 'data', 'current-season', 'fixtures-all.openligadb.json');
const REPORT_DIR = process.env.REPORT_DIR || path.join(__dirname, 'data', 'current-season');
const SIMS = Number(process.env.SIMS || 30000);
const TOTAL_MATCHES = 34;
const MODEL_CONFIG = loadModelConfig({ baseDir: __dirname, env: process.env });
const HOME_ADVANTAGE = MODEL_CONFIG.homeAdv;
const FORM_WEIGHT = MODEL_CONFIG.formWeight;
const POWER_TILT = MODEL_CONFIG.powerTilt;
const XG_RATIO_CAP = MODEL_CONFIG.xgRatioCap;

function readTable(filePath) {
  const rows = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(rows) || rows.length !== 18) {
    throw new Error('data/current-season/current-table.json must contain 18 teams.');
  }
  return rows.map((r) => ({
    team: r.team,
    played: Number(r.played),
    won: Number(r.won),
    drawn: Number(r.drawn),
    lost: Number(r.lost),
    gf: Number(r.gf),
    ga: Number(r.ga),
    points: Number(r.points),
  }));
}

function poisson(lambda) {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= Math.random();
  } while (p > L);
  return k - 1;
}

function teamModel(table, allFixtures = null) {
  const totalPlayed = table.reduce((s, t) => s + t.played, 0);
  const totalGoals = table.reduce((s, t) => s + t.gf, 0);
  const avgGoalsPerTeamGameRaw = totalPlayed > 0 ? (totalGoals / totalPlayed) : 0;
  const avgGoalsPerTeamGame = Number.isFinite(avgGoalsPerTeamGameRaw) && avgGoalsPerTeamGameRaw > 0 ? avgGoalsPerTeamGameRaw : 1.35;
  const teamNames = table.map((t) => t.team);
  const splitMap = new Map(teamNames.map((t) => [t, { hp: 0, hg: 0, hga: 0, ap: 0, ag: 0, aga: 0 }]));
  if (Array.isArray(allFixtures)) {
    for (const f of allFixtures) {
      if (!f || !f.finished) continue;
      const home = f.homeTeam;
      const away = f.awayTeam;
      const gh = Number(f.homeGoals);
      const ga = Number(f.awayGoals);
      if (!splitMap.has(home) || !splitMap.has(away)) continue;
      if (!Number.isFinite(gh) || !Number.isFinite(ga)) continue;
      const hs = splitMap.get(home);
      const as = splitMap.get(away);
      hs.hp += 1;
      hs.hg += gh;
      hs.hga += ga;
      as.ap += 1;
      as.ag += ga;
      as.aga += gh;
    }
  }
  const totalHomePlayed = [...splitMap.values()].reduce((s, x) => s + x.hp, 0);
  const totalAwayPlayed = [...splitMap.values()].reduce((s, x) => s + x.ap, 0);
  const totalHomeGoals = [...splitMap.values()].reduce((s, x) => s + x.hg, 0);
  const totalAwayGoals = [...splitMap.values()].reduce((s, x) => s + x.ag, 0);
  const avgHomeGoals = totalHomePlayed > 0 ? (totalHomeGoals / totalHomePlayed) : (avgGoalsPerTeamGame * HOME_ADVANTAGE);
  const avgAwayGoals = totalAwayPlayed > 0 ? (totalAwayGoals / totalAwayPlayed) : (avgGoalsPerTeamGame / HOME_ADVANTAGE);

  return table.map((t) => {
    const gfpg = t.played > 0 ? (t.gf / t.played) : 0;
    const gapg = t.played > 0 ? (t.ga / t.played) : 0;
    const attRaw = gfpg / avgGoalsPerTeamGame;
    const defRaw = gapg / avgGoalsPerTeamGame;
    const shrink = t.played / (t.played + 8);
    const att = 1 + ((FORM_WEIGHT * attRaw + (1 - FORM_WEIGHT)) - 1) * shrink;
    const def = 1 + ((FORM_WEIGHT * defRaw + (1 - FORM_WEIGHT)) - 1) * shrink;
    const remaining = Math.max(TOTAL_MATCHES - t.played, 0);
    const ppg = t.played > 0 ? (t.points / t.played) : 0;
    const gdpg = t.played > 0 ? ((t.gf - t.ga) / t.played) : 0;
    const sp = splitMap.get(t.team) || { hp: 0, hg: 0, hga: 0, ap: 0, ag: 0, aga: 0 };
    const hAttRaw = (sp.hp > 0 ? (sp.hg / sp.hp) : avgHomeGoals) / (avgHomeGoals || 1.0);
    const hDefRaw = (sp.hp > 0 ? (sp.hga / sp.hp) : avgAwayGoals) / (avgAwayGoals || 1.0);
    const aAttRaw = (sp.ap > 0 ? (sp.ag / sp.ap) : avgAwayGoals) / (avgAwayGoals || 1.0);
    const aDefRaw = (sp.ap > 0 ? (sp.aga / sp.ap) : avgHomeGoals) / (avgHomeGoals || 1.0);
    const hShrink = sp.hp / (sp.hp + 6);
    const aShrink = sp.ap / (sp.ap + 6);
    const attHome = 1 + ((FORM_WEIGHT * hAttRaw + (1 - FORM_WEIGHT)) - 1) * hShrink;
    const defHome = 1 + ((FORM_WEIGHT * hDefRaw + (1 - FORM_WEIGHT)) - 1) * hShrink;
    const attAway = 1 + ((FORM_WEIGHT * aAttRaw + (1 - FORM_WEIGHT)) - 1) * aShrink;
    const defAway = 1 + ((FORM_WEIGHT * aDefRaw + (1 - FORM_WEIGHT)) - 1) * aShrink;
    return {
      ...t,
      remaining,
      att,
      def,
      attHome: Number.isFinite(attHome) ? attHome : att,
      defHome: Number.isFinite(defHome) ? defHome : def,
      attAway: Number.isFinite(attAway) ? attAway : att,
      defAway: Number.isFinite(defAway) ? defAway : def,
      baseGoals: avgGoalsPerTeamGame,
      ppg,
      gdpg,
    };
  });
}

function buildPowerByTeam(teams) {
  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / (arr.length || 1);
  const std = (arr) => {
    const m = mean(arr);
    const v = mean(arr.map((x) => (x - m) ** 2));
    return Math.sqrt(v) || 1;
  };
  const ppgVals = teams.map((t) => t.ppg || 0);
  const gdVals = teams.map((t) => t.gdpg || 0);
  const meanPpg = mean(ppgVals);
  const meanGd = mean(gdVals);
  const stdPpg = std(ppgVals);
  const stdGd = std(gdVals);
  const map = new Map();
  for (const t of teams) {
    const ppgZ = ((t.ppg || 0) - meanPpg) / stdPpg;
    const gdZ = ((t.gdpg || 0) - meanGd) / stdGd;
    map.set(t.team, (0.65 * ppgZ) + (0.35 * gdZ));
  }
  return map;
}

function normalizeTeamName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

function mapTeamName(rawName, teamsByNorm) {
  const norm = normalizeTeamName(rawName);
  if (teamsByNorm.has(norm)) return teamsByNorm.get(norm);
  const alias = TEAM_NAME_ALIASES[norm];
  if (alias) return alias;
  return null;
}

function readRemainingFixtures(filePath, teams) {
  if (!fs.existsSync(filePath)) return null;
  const rows = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(rows)) return null;

  const teamsByNorm = new Map(teams.map((t) => [normalizeTeamName(t.team), t.team]));
  const fixtures = [];

  for (const row of rows) {
    const homeRaw = row.homeTeam || row.team1?.teamName || row.team1 || row.home;
    const awayRaw = row.awayTeam || row.team2?.teamName || row.team2 || row.away;
    const round = Number(row.round || row.groupOrderID || row.matchday || 0);
    const date = row.matchDateTimeUTC || row.matchDateTime || row.date || null;

    const home = mapTeamName(homeRaw, teamsByNorm);
    const away = mapTeamName(awayRaw, teamsByNorm);
    if (!home || !away) continue;
    if (home === away) continue;

    fixtures.push({ home, away, round, date });
  }

  return fixtures;
}

function readAllFixtures(filePath, teams) {
  if (!fs.existsSync(filePath)) return null;
  const rows = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(rows)) return null;

  const teamsByNorm = new Map(teams.map((t) => [normalizeTeamName(t.team), t.team]));
  const fixtures = [];
  for (const row of rows) {
    const homeRaw = row.homeTeam || row.team1?.teamName || row.team1 || row.home;
    const awayRaw = row.awayTeam || row.team2?.teamName || row.team2 || row.away;
    const home = mapTeamName(homeRaw, teamsByNorm);
    const away = mapTeamName(awayRaw, teamsByNorm);
    if (!home || !away || home === away) continue;
    fixtures.push({
      homeTeam: home,
      awayTeam: away,
      finished: Boolean(row.finished),
      homeGoals: Number.isFinite(Number(row.homeGoals)) ? Number(row.homeGoals) : null,
      awayGoals: Number.isFinite(Number(row.awayGoals)) ? Number(row.awayGoals) : null,
    });
  }
  return fixtures;
}

function rankTable(teams) {
  return [...teams].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const gdA = a.gf - a.ga;
    const gdB = b.gf - b.ga;
    if (gdB !== gdA) return gdB - gdA;
    if (b.gf !== a.gf) return b.gf - a.gf;
    return a.team.localeCompare(b.team);
  });
}

function quantile(sortedVals, q) {
  if (!sortedVals.length) return null;
  if (q <= 0) return sortedVals[0];
  if (q >= 1) return sortedVals[sortedVals.length - 1];
  const pos = (sortedVals.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedVals[lo];
  const w = pos - lo;
  return sortedVals[lo] * (1 - w) + sortedVals[hi] * w;
}

function pct(x) {
  return (x * 100).toFixed(1);
}

function bar(prob, width = 24) {
  const filled = Math.round(prob * width);
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))}`;
}

function simulateSeasonSynthetic(baseTeams) {
  const teams = baseTeams.map((t) => ({ ...t }));
  const powerByTeam = buildPowerByTeam(teams);
  const remainingByTeam = new Map(teams.map((t) => [t.team, t.remaining]));

  while (true) {
    const active = teams.filter((t) => (remainingByTeam.get(t.team) || 0) > 0);
    if (active.length === 0) break;
    if (active.length % 2 !== 0) {
      throw new Error('Odd number of teams with remaining matches. Cannot pair fixtures.');
    }

    // One synthetic matchday: random pairings among teams that still have matches left.
    const shuffled = [...active].sort(() => Math.random() - 0.5);
    for (let i = 0; i < shuffled.length; i += 2) {
      const a = shuffled[i];
      const b = shuffled[i + 1];
      if (!b) continue;

      const aRem = remainingByTeam.get(a.team);
      const bRem = remainingByTeam.get(b.team);
      if (aRem <= 0 || bRem <= 0) continue;

      const home = Math.random() < 0.5 ? a : b;
      const away = home.team === a.team ? b : a;

      const pHome = powerByTeam.get(home.team) || 0;
      const pAway = powerByTeam.get(away.team) || 0;
      const rawTilt = Math.exp(POWER_TILT * (pHome - pAway));
      const tilt = Math.max(1 / XG_RATIO_CAP, Math.min(XG_RATIO_CAP, rawTilt));
      const baseGoals = Number.isFinite(Number(home.baseGoals))
        ? Number(home.baseGoals)
        : (Number.isFinite(Number(away.baseGoals)) ? Number(away.baseGoals) : 1.35);
      const lambdaHome = Math.max(0.05, (baseGoals * HOME_ADVANTAGE) * (home.attHome || home.att) * (away.defAway || away.def) * tilt);
      const lambdaAway = Math.max(0.05, (baseGoals / HOME_ADVANTAGE) * (away.attAway || away.att) * (home.defHome || home.def) / tilt);
      const gHome = poisson(lambdaHome);
      const gAway = poisson(lambdaAway);

      home.gf += gHome;
      home.ga += gAway;
      away.gf += gAway;
      away.ga += gHome;

      if (gHome > gAway) {
        home.points += 3;
      } else if (gAway > gHome) {
        away.points += 3;
      } else {
        home.points += 1;
        away.points += 1;
      }

      remainingByTeam.set(a.team, aRem - 1);
      remainingByTeam.set(b.team, bRem - 1);
    }
  }

  return rankTable(teams);
}

function simulateSeasonWithFixtures(baseTeams, fixtures) {
  const teams = baseTeams.map((t) => ({ ...t }));
  const byName = new Map(teams.map((t) => [t.team, t]));
  const powerByTeam = buildPowerByTeam(teams);

  const ordered = [...fixtures].sort((a, b) => {
    if (a.round !== b.round) return a.round - b.round;
    if (a.date && b.date) return String(a.date).localeCompare(String(b.date));
    return 0;
  });

  for (const f of ordered) {
    const home = byName.get(f.home);
    const away = byName.get(f.away);
    if (!home || !away) continue;

    const pHome = powerByTeam.get(home.team) || 0;
    const pAway = powerByTeam.get(away.team) || 0;
    const rawTilt = Math.exp(POWER_TILT * (pHome - pAway));
    const tilt = Math.max(1 / XG_RATIO_CAP, Math.min(XG_RATIO_CAP, rawTilt));
    const baseGoals = Number.isFinite(Number(home.baseGoals))
      ? Number(home.baseGoals)
      : (Number.isFinite(Number(away.baseGoals)) ? Number(away.baseGoals) : 1.35);
    const lambdaHome = Math.max(0.05, (baseGoals * HOME_ADVANTAGE) * (home.attHome || home.att) * (away.defAway || away.def) * tilt);
    const lambdaAway = Math.max(0.05, (baseGoals / HOME_ADVANTAGE) * (away.attAway || away.att) * (home.defHome || home.def) / tilt);
    const gHome = poisson(lambdaHome);
    const gAway = poisson(lambdaAway);

    home.gf += gHome;
    home.ga += gAway;
    away.gf += gAway;
    away.ga += gHome;

    if (gHome > gAway) {
      home.points += 3;
    } else if (gAway > gHome) {
      away.points += 3;
    } else {
      home.points += 1;
      away.points += 1;
    }
  }

  return rankTable(teams);
}

function main() {
  const raw = readTable(TABLE_PATH);
  const allFixtures = readAllFixtures(ALL_FIXTURES_PATH, raw);
  const baseTeams = teamModel(raw, allFixtures);
  const fixtures = readRemainingFixtures(FIXTURES_PATH, baseTeams);
  const names = baseTeams.map((t) => t.team);
  const posCounts = new Map();
  const pointsTotals = new Map();
  const pointsSamples = new Map();

  names.forEach((n) => {
    posCounts.set(n, Array(18).fill(0));
    pointsTotals.set(n, 0);
    pointsSamples.set(n, []);
  });

  for (let i = 0; i < SIMS; i += 1) {
    const final = fixtures && fixtures.length > 0
      ? simulateSeasonWithFixtures(baseTeams, fixtures)
      : simulateSeasonSynthetic(baseTeams);
    final.forEach((t, idx) => {
      posCounts.get(t.team)[idx] += 1;
      pointsTotals.set(t.team, pointsTotals.get(t.team) + t.points);
      pointsSamples.get(t.team).push(t.points);
    });
  }

  const summary = names.map((team) => {
    const counts = posCounts.get(team);
    const pts = pointsSamples.get(team).slice().sort((a, b) => a - b);
    const p = (idx) => counts[idx] / SIMS;
    const posProbs = counts.map((c, i) => ({ position: i + 1, prob: c / SIMS }));
    const likelyPos = [...posProbs].sort((a, b) => b.prob - a.prob).slice(0, 3);
    return {
      team,
      avgPoints: pointsTotals.get(team) / SIMS,
      p05: quantile(pts, 0.05),
      p50: quantile(pts, 0.5),
      p95: quantile(pts, 0.95),
      p1: p(0),
      pTop2: p(0) + p(1),
      pTop3: p(0) + p(1) + p(2),
      pBottom3: p(15) + p(16) + p(17),
      p17_18: p(16) + p(17),
      p16: p(15),
      positions: posProbs,
      likelyPos,
    };
  }).sort((a, b) => b.pTop2 - a.pTop2);

  console.log(`Simulations: ${SIMS}`);
  console.log(`Source table: ${path.relative(__dirname, TABLE_PATH)}`);
  if (fixtures && fixtures.length > 0) {
    console.log(`Remaining fixtures: ${fixtures.length} (from ${path.relative(__dirname, FIXTURES_PATH)})`);
  } else {
    console.log('Remaining fixtures: synthetic random pairings (no fixture file found)');
  }
  console.log('');
  console.log('Team                           AvgPts   P05   P50   P95   1st%   Top2%   Top3%   16th%  17-18%  Bottom3%');
  console.log('---------------------------------------------------------------------------------------------------------');
  summary.forEach((s) => {
    const row = [
      s.team.padEnd(30),
      s.avgPoints.toFixed(1).padStart(6),
      s.p05.toFixed(1).padStart(5),
      s.p50.toFixed(1).padStart(5),
      s.p95.toFixed(1).padStart(5),
      pct(s.p1).padStart(6),
      pct(s.pTop2).padStart(7),
      pct(s.pTop3).padStart(7),
      pct(s.p16).padStart(7),
      pct(s.p17_18).padStart(7),
      pct(s.pBottom3).padStart(9),
    ];
    console.log(row.join(' '));
  });

  console.log('');
  console.log('Top-2 Race Chart');
  summary
    .slice(0, 10)
    .sort((a, b) => b.pTop2 - a.pTop2)
    .forEach((s) => console.log(`${s.team.padEnd(30)} ${bar(s.pTop2)} ${pct(s.pTop2)}%`));

  console.log('');
  console.log('Relegation (Bottom-3) Risk Chart');
  [...summary]
    .sort((a, b) => b.pBottom3 - a.pBottom3)
    .slice(0, 10)
    .forEach((s) => console.log(`${s.team.padEnd(30)} ${bar(s.pBottom3)} ${pct(s.pBottom3)}%`));

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const jsonPath = path.join(REPORT_DIR, 'prediction-summary.json');
  const mdPath = path.join(REPORT_DIR, 'prediction-report.md');
  fs.writeFileSync(jsonPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    sims: SIMS,
    sourceTable: path.relative(__dirname, TABLE_PATH),
    sourceFixtures: fixtures && fixtures.length > 0 ? path.relative(__dirname, FIXTURES_PATH) : null,
    summary,
  }, null, 2));

  const mdLines = [];
  mdLines.push('# 2. Bundesliga Projection');
  mdLines.push('');
  mdLines.push(`- Simulations: ${SIMS}`);
  mdLines.push(`- Source table: \`${path.relative(__dirname, TABLE_PATH)}\``);
  mdLines.push(`- Remaining fixtures: ${fixtures && fixtures.length > 0 ? `${fixtures.length} (\`${path.relative(__dirname, FIXTURES_PATH)}\`)` : 'synthetic pairing'}`);
  mdLines.push('');
  mdLines.push('| Team | AvgPts | P05 | P50 | P95 | 1st% | Top2% | Top3% | 16th% | 17-18% | Bottom3% |');
  mdLines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  summary.forEach((s) => {
    mdLines.push(`| ${s.team} | ${s.avgPoints.toFixed(1)} | ${s.p05.toFixed(1)} | ${s.p50.toFixed(1)} | ${s.p95.toFixed(1)} | ${pct(s.p1)} | ${pct(s.pTop2)} | ${pct(s.pTop3)} | ${pct(s.p16)} | ${pct(s.p17_18)} | ${pct(s.pBottom3)} |`);
  });
  mdLines.push('');
  mdLines.push('## Top-2 Chart');
  summary
    .slice(0, 10)
    .sort((a, b) => b.pTop2 - a.pTop2)
    .forEach((s) => mdLines.push(`- \`${s.team}\` ${bar(s.pTop2)} ${pct(s.pTop2)}%`));
  mdLines.push('');
  mdLines.push('## Bottom-3 Risk Chart');
  [...summary]
    .sort((a, b) => b.pBottom3 - a.pBottom3)
    .slice(0, 10)
    .forEach((s) => mdLines.push(`- \`${s.team}\` ${bar(s.pBottom3)} ${pct(s.pBottom3)}%`));
  mdLines.push('');
  mdLines.push('## Most Likely Positions');
  summary.forEach((s) => {
    const top3Pos = s.likelyPos.map((x) => `P${x.position} ${pct(x.prob)}%`).join(', ');
    mdLines.push(`- \`${s.team}\`: ${top3Pos}`);
  });
  fs.writeFileSync(mdPath, `${mdLines.join('\n')}\n`);
  console.log('');
  console.log(`Saved report: ${path.relative(__dirname, mdPath)}`);
  console.log(`Saved data:   ${path.relative(__dirname, jsonPath)}`);
}

main();
