#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { TEAM_NAME_ALIASES } = require('../team-aliases');
const { DEFAULT_MODEL_CONFIG, sanitizeModelConfig } = require('../model-config');

const ROOT = path.join(__dirname, '..');
const HIST_DIR = path.join(ROOT, 'data', 'historical');
const OUT_DIR = path.join(ROOT, 'data', 'backtest');
const OUT_REPORT_JSON = path.join(OUT_DIR, 'report.json');
const OUT_REPORT_MD = path.join(OUT_DIR, 'report.md');
const OUT_MODEL_CONFIG = path.join(ROOT, 'data', 'current-season', 'model-config.json');

const MIN_ROUND_RANK = Number(process.env.BACKTEST_MIN_ROUND_RANK || 10);
const MAX_ROUND_RANK = Number(process.env.BACKTEST_MAX_ROUND_RANK || 30);
const ECE_BINS = Number(process.env.BACKTEST_ECE_BINS || 10);

function normalizeTeamName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

function rankRows(rowsMap) {
  return [...rowsMap.values()].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const gdA = a.gf - a.ga;
    const gdB = b.gf - b.ga;
    if (gdB !== gdA) return gdB - gdA;
    if (b.gf !== a.gf) return b.gf - a.gf;
    return a.team.localeCompare(b.team);
  });
}

function makeTeamRow(team) {
  return {
    team,
    points: 0,
    gf: 0,
    ga: 0,
    played: 0,
    hPlayed: 0,
    aPlayed: 0,
    hgf: 0,
    hga: 0,
    agf: 0,
    aga: 0,
  };
}

function poissonPMF(k, lambda) {
  let fact = 1;
  for (let i = 2; i <= k; i += 1) fact *= i;
  return Math.exp(-lambda) * (Math.pow(lambda, k) / fact);
}

function matchProbabilities(lambdaHome, lambdaAway, maxGoals = 9) {
  let pHome = 0;
  let pDraw = 0;
  let pAway = 0;
  let total = 0;
  for (let gh = 0; gh <= maxGoals; gh += 1) {
    const ph = poissonPMF(gh, lambdaHome);
    for (let ga = 0; ga <= maxGoals; ga += 1) {
      const pa = poissonPMF(ga, lambdaAway);
      const p = ph * pa;
      total += p;
      if (gh > ga) pHome += p;
      else if (gh < ga) pAway += p;
      else pDraw += p;
    }
  }
  if (total <= 0) return { pHome: 1 / 3, pDraw: 1 / 3, pAway: 1 / 3 };
  let h = pHome / total;
  let d = pDraw / total;
  let a = pAway / total;
  const closeness = Math.exp(-Math.abs(lambdaHome - lambdaAway));
  const drawBoost = 0.08 * closeness;
  const transferable = Math.max(0, Math.min(drawBoost, h + a - 0.02));
  if (transferable > 0) {
    const denom = (h + a) || 1;
    const shareH = h / denom;
    const shareA = a / denom;
    h -= transferable * shareH;
    a -= transferable * shareA;
    d += transferable;
  }
  return { pHome: h, pDraw: d, pAway: a };
}

function buildStrengths(tableRows, cfg) {
  const totalPlayed = tableRows.reduce((s, t) => s + t.played, 0);
  const totalGoals = tableRows.reduce((s, t) => s + t.gf, 0);
  const avgGoalsPerTeamGameRaw = totalPlayed > 0 ? (totalGoals / totalPlayed) : 0;
  const avgGoalsPerTeamGame = Number.isFinite(avgGoalsPerTeamGameRaw) && avgGoalsPerTeamGameRaw > 0 ? avgGoalsPerTeamGameRaw : 1.35;

  const rows = tableRows.map((t) => {
    const gfpg = t.played > 0 ? (t.gf / t.played) : 0;
    const gapg = t.played > 0 ? (t.ga / t.played) : 0;
    const ppg = t.played > 0 ? (t.points / t.played) : 0;
    const gdpg = t.played > 0 ? ((t.gf - t.ga) / t.played) : 0;
    const hgfpg = t.hPlayed > 0 ? (t.hgf / t.hPlayed) : 0;
    const hgapg = t.hPlayed > 0 ? (t.hga / t.hPlayed) : 0;
    const agfpg = t.aPlayed > 0 ? (t.agf / t.aPlayed) : 0;
    const agapg = t.aPlayed > 0 ? (t.aga / t.aPlayed) : 0;
    return { ...t, gfpg, gapg, ppg, gdpg, hgfpg, hgapg, agfpg, agapg };
  });

  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / (arr.length || 1);
  const std = (arr) => {
    const m = mean(arr);
    const v = mean(arr.map((x) => (x - m) ** 2));
    return Math.sqrt(v) || 1;
  };
  const meanPpg = mean(rows.map((r) => r.ppg));
  const stdPpg = std(rows.map((r) => r.ppg));
  const meanGdpg = mean(rows.map((r) => r.gdpg));
  const stdGdpg = std(rows.map((r) => r.gdpg));

  const totalHomePlayed = rows.reduce((s, t) => s + t.hPlayed, 0);
  const totalAwayPlayed = rows.reduce((s, t) => s + t.aPlayed, 0);
  const totalHomeGoals = rows.reduce((s, t) => s + t.hgf, 0);
  const totalAwayGoals = rows.reduce((s, t) => s + t.agf, 0);
  const avgHomeGoals = totalHomePlayed > 0 ? (totalHomeGoals / totalHomePlayed) : (avgGoalsPerTeamGame * cfg.homeAdv);
  const avgAwayGoals = totalAwayPlayed > 0 ? (totalAwayGoals / totalAwayPlayed) : (avgGoalsPerTeamGame / cfg.homeAdv);

  const byTeam = new Map();
  for (const t of rows) {
    const attRaw = t.gfpg / avgGoalsPerTeamGame;
    const defRaw = t.gapg / avgGoalsPerTeamGame;
    const shrink = t.played / (t.played + 8);
    const att = 1 + ((cfg.formWeight * attRaw + (1 - cfg.formWeight)) - 1) * shrink;
    const def = 1 + ((cfg.formWeight * defRaw + (1 - cfg.formWeight)) - 1) * shrink;
    const hAttRaw = (t.hPlayed > 0 ? t.hgfpg : avgHomeGoals) / (avgHomeGoals || 1.0);
    const hDefRaw = (t.hPlayed > 0 ? t.hgapg : avgAwayGoals) / (avgAwayGoals || 1.0);
    const aAttRaw = (t.aPlayed > 0 ? t.agfpg : avgAwayGoals) / (avgAwayGoals || 1.0);
    const aDefRaw = (t.aPlayed > 0 ? t.agapg : avgHomeGoals) / (avgHomeGoals || 1.0);
    const hShrink = t.hPlayed / (t.hPlayed + 6);
    const aShrink = t.aPlayed / (t.aPlayed + 6);
    const attHome = 1 + ((cfg.formWeight * hAttRaw + (1 - cfg.formWeight)) - 1) * hShrink;
    const defHome = 1 + ((cfg.formWeight * hDefRaw + (1 - cfg.formWeight)) - 1) * hShrink;
    const attAway = 1 + ((cfg.formWeight * aAttRaw + (1 - cfg.formWeight)) - 1) * aShrink;
    const defAway = 1 + ((cfg.formWeight * aDefRaw + (1 - cfg.formWeight)) - 1) * aShrink;
    const ppgZ = (t.ppg - meanPpg) / stdPpg;
    const gdZ = (t.gdpg - meanGdpg) / stdGdpg;
    const power = 0.65 * ppgZ + 0.35 * gdZ;
    byTeam.set(t.team, {
      att,
      def,
      attHome: Number.isFinite(attHome) ? attHome : att,
      defHome: Number.isFinite(defHome) ? defHome : def,
      attAway: Number.isFinite(attAway) ? attAway : att,
      defAway: Number.isFinite(defAway) ? defAway : def,
      power
    });
  }
  return byTeam;
}

function adjustedXG(homeStrength, awayStrength, cfg) {
  const rawTilt = Math.exp(cfg.powerTilt * (homeStrength.power - awayStrength.power));
  const tilt = Math.max(1 / cfg.xgRatioCap, Math.min(cfg.xgRatioCap, rawTilt));
  const xgHome = Math.max(0.05, (1.35 * cfg.homeAdv) * (homeStrength.attHome || homeStrength.att) * (awayStrength.defAway || awayStrength.def) * tilt);
  const xgAway = Math.max(0.05, (1.35 / cfg.homeAdv) * (awayStrength.attAway || awayStrength.att) * (homeStrength.defHome || homeStrength.def) / tilt);
  return { xgHome, xgAway };
}

function applyResult(rows, home, away, gHome, gAway) {
  const h = rows.get(home);
  const a = rows.get(away);
  if (!h || !a) return;
  h.played += 1;
  a.played += 1;
  h.hPlayed += 1;
  a.aPlayed += 1;
  h.gf += gHome;
  h.ga += gAway;
  a.gf += gAway;
  a.ga += gHome;
  h.hgf += gHome;
  h.hga += gAway;
  a.agf += gAway;
  a.aga += gHome;
  if (gHome > gAway) h.points += 3;
  else if (gAway > gHome) a.points += 3;
  else {
    h.points += 1;
    a.points += 1;
  }
}

function spearmanRankCorrelation(rankA, rankB, teams) {
  const n = teams.length;
  if (n < 2) return 0;
  let sumD2 = 0;
  for (const t of teams) {
    const da = Number(rankA.get(t) || n);
    const db = Number(rankB.get(t) || n);
    const d = da - db;
    sumD2 += d * d;
  }
  return 1 - ((6 * sumD2) / (n * (n * n - 1)));
}

function pairwiseOrderAccuracy(rankA, rankB, teams) {
  const n = teams.length;
  if (n < 2) return 0;
  let ok = 0;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const ti = teams[i];
      const tj = teams[j];
      const a = (rankA.get(ti) || n) - (rankA.get(tj) || n);
      const b = (rankB.get(ti) || n) - (rankB.get(tj) || n);
      if (a === 0 || b === 0) continue;
      if ((a < 0 && b < 0) || (a > 0 && b > 0)) ok += 1;
      total += 1;
    }
  }
  return total > 0 ? (ok / total) : 0;
}

function top3SetHitRate(rankA, rankB, teams) {
  const sortedA = [...teams].sort((x, y) => (rankA.get(x) || 999) - (rankA.get(y) || 999)).slice(0, 3);
  const sortedB = [...teams].sort((x, y) => (rankB.get(x) || 999) - (rankB.get(y) || 999)).slice(0, 3);
  const setB = new Set(sortedB);
  let hit = 0;
  for (const t of sortedA) if (setB.has(t)) hit += 1;
  return hit / 3;
}

function loadSeason(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(raw)) return null;
  const fixtures = [];
  const names = new Set();
  for (const m of raw) {
    const round = Number(m.match_round || 0);
    const status = String(m.match_status || '').toLowerCase();
    const hg = Number(m.match_hometeam_score);
    const ag = Number(m.match_awayteam_score);
    if (!round || round < 1 || round > 34) continue;
    if (status !== 'finished') continue;
    if (!Number.isFinite(hg) || !Number.isFinite(ag)) continue;
    const homeRaw = String(m.match_hometeam_name || '');
    const awayRaw = String(m.match_awayteam_name || '');
    if (!homeRaw || !awayRaw) continue;
    names.add(homeRaw);
    names.add(awayRaw);
    fixtures.push({ round, home: homeRaw, away: awayRaw, homeGoals: hg, awayGoals: ag });
  }
  if (fixtures.length === 0) return null;
  const teams = [...names].sort((a, b) => a.localeCompare(b));
  const byNorm = new Map(teams.map((t) => [normalizeTeamName(t), t]));
  for (const [k, v] of Object.entries(TEAM_NAME_ALIASES)) {
    if (!byNorm.has(k) && teams.includes(v)) byNorm.set(k, v);
  }
  const normalizedFixtures = fixtures.map((f) => ({
    ...f,
    home: byNorm.get(normalizeTeamName(f.home)) || f.home,
    away: byNorm.get(normalizeTeamName(f.away)) || f.away,
  }));
  return { teams, fixtures: normalizedFixtures };
}

function evaluateSeason(season, cfg) {
  const rows = new Map(season.teams.map((t) => [t, makeTeamRow(t)]));
  const byRound = new Map();
  for (const f of season.fixtures) {
    if (!byRound.has(f.round)) byRound.set(f.round, []);
    byRound.get(f.round).push(f);
  }
  const rounds = [...byRound.keys()].sort((a, b) => a - b);
  const finalRows = new Map(season.teams.map((t) => [t, makeTeamRow(t)]));
  for (const f of season.fixtures) applyResult(finalRows, f.home, f.away, f.homeGoals, f.awayGoals);
  const finalRank = new Map(rankRows(finalRows).map((r, i) => [r.team, i + 1]));

  let nMatches = 0;
  let logLossSum = 0;
  let brierSum = 0;
  let hitCount = 0;
  const classTotal = { H: 0, D: 0, A: 0 };
  const classHit = { H: 0, D: 0, A: 0 };
  const eceCount = Array.from({ length: ECE_BINS }, () => 0);
  const eceConfSum = Array.from({ length: ECE_BINS }, () => 0);
  const eceAccSum = Array.from({ length: ECE_BINS }, () => 0);
  let rankMaeSum = 0;
  let rankMaeCount = 0;
  let rankRoundCount = 0;
  let spearmanSum = 0;
  let pairwiseSum = 0;
  let top3HitSum = 0;

  for (const round of rounds) {
    const roundFixtures = byRound.get(round) || [];
    const strength = buildStrengths([...rows.values()], cfg);
    for (const f of roundFixtures) {
      const hs = strength.get(f.home);
      const as = strength.get(f.away);
      if (!hs || !as) continue;
      const { xgHome, xgAway } = adjustedXG(hs, as, cfg);
      const p = matchProbabilities(xgHome, xgAway);
      const isHome = f.homeGoals > f.awayGoals;
      const isDraw = f.homeGoals === f.awayGoals;
      const pActual = Math.max(1e-12, isHome ? p.pHome : isDraw ? p.pDraw : p.pAway);
      logLossSum += -Math.log(pActual);
      const oH = isHome ? 1 : 0;
      const oD = isDraw ? 1 : 0;
      const oA = isHome || isDraw ? 0 : 1;
      brierSum += (((p.pHome - oH) ** 2) + ((p.pDraw - oD) ** 2) + ((p.pAway - oA) ** 2)) / 3;
      const pMax = Math.max(p.pHome, p.pDraw, p.pAway);
      const pred = p.pHome === pMax ? 'H' : (p.pDraw === pMax ? 'D' : 'A');
      const actual = isHome ? 'H' : (isDraw ? 'D' : 'A');
      classTotal[actual] += 1;
      if (pred === actual) hitCount += 1;
      if (pred === actual) classHit[actual] += 1;
      const bin = Math.min(ECE_BINS - 1, Math.floor(Math.max(0, Math.min(0.999999, pMax)) * ECE_BINS));
      eceCount[bin] += 1;
      eceConfSum[bin] += pMax;
      eceAccSum[bin] += pred === actual ? 1 : 0;
      nMatches += 1;
    }

    for (const f of roundFixtures) applyResult(rows, f.home, f.away, f.homeGoals, f.awayGoals);

    if (round >= MIN_ROUND_RANK && round <= MAX_ROUND_RANK) {
      const rem = season.fixtures.filter((f) => f.round > round);
      const projRows = new Map([...rows.entries()].map(([k, v]) => [k, { ...v }]));
      const s2 = buildStrengths([...projRows.values()], cfg);
      for (const f of rem) {
        const hs = s2.get(f.home);
        const as = s2.get(f.away);
        if (!hs || !as) continue;
        const { xgHome, xgAway } = adjustedXG(hs, as, cfg);
        const p = matchProbabilities(xgHome, xgAway);
        const h = projRows.get(f.home);
        const a = projRows.get(f.away);
        h.gf += xgHome; h.ga += xgAway; h.points += (3 * p.pHome) + p.pDraw;
        a.gf += xgAway; a.ga += xgHome; a.points += (3 * p.pAway) + p.pDraw;
      }
      const projRank = new Map(rankRows(projRows).map((r, i) => [r.team, i + 1]));
      for (const t of season.teams) {
        rankMaeSum += Math.abs((projRank.get(t) || 18) - (finalRank.get(t) || 18));
        rankMaeCount += 1;
      }
      rankRoundCount += 1;
      spearmanSum += spearmanRankCorrelation(projRank, finalRank, season.teams);
      pairwiseSum += pairwiseOrderAccuracy(projRank, finalRank, season.teams);
      top3HitSum += top3SetHitRate(projRank, finalRank, season.teams);
    }
  }

  const classRates = ['H', 'D', 'A']
    .filter((k) => classTotal[k] > 0)
    .map((k) => classHit[k] / classTotal[k]);
  const balancedHitRate = classRates.length
    ? classRates.reduce((a, b) => a + b, 0) / classRates.length
    : 0;

  let ece = 0;
  if (nMatches > 0) {
    for (let i = 0; i < ECE_BINS; i += 1) {
      if (!eceCount[i]) continue;
      const conf = eceConfSum[i] / eceCount[i];
      const acc = eceAccSum[i] / eceCount[i];
      ece += (eceCount[i] / nMatches) * Math.abs(acc - conf);
    }
  }

  return {
    matches: nMatches,
    logLoss: nMatches > 0 ? (logLossSum / nMatches) : 0,
    brier: nMatches > 0 ? (brierSum / nMatches) : 0,
    hitRate: nMatches > 0 ? (hitCount / nMatches) : 0,
    balancedHitRate,
    ece,
    spearman: rankRoundCount > 0 ? (spearmanSum / rankRoundCount) : 0,
    pairwiseAcc: rankRoundCount > 0 ? (pairwiseSum / rankRoundCount) : 0,
    top3Hit: rankRoundCount > 0 ? (top3HitSum / rankRoundCount) : 0,
    classTotal,
    classHit,
    eceBins: {
      count: eceCount,
      confSum: eceConfSum,
      accSum: eceAccSum,
    },
    rankMae: rankMaeCount > 0 ? (rankMaeSum / rankMaeCount) : 0,
  };
}

function buildGrid() {
  const homeAdvVals = (process.env.BACKTEST_HOME_ADV || '1.06,1.10,1.12,1.15,1.18').split(',').map(Number);
  const formVals = (process.env.BACKTEST_FORM_WEIGHT || '0.55,0.70,0.80,0.90').split(',').map(Number);
  const tiltVals = (process.env.BACKTEST_POWER_TILT || '0.04,0.08,0.12').split(',').map(Number);
  const capVals = (process.env.BACKTEST_XG_RATIO_CAP || '1.6,2.0,2.4').split(',').map(Number);
  const grid = [];
  for (const homeAdv of homeAdvVals) {
    for (const formWeight of formVals) {
      for (const powerTilt of tiltVals) {
        for (const xgRatioCap of capVals) {
          grid.push(sanitizeModelConfig({ homeAdv, formWeight, powerTilt, xgRatioCap }));
        }
      }
    }
  }
  return grid;
}

function main() {
  const files = fs.readdirSync(HIST_DIR)
    .filter((f) => /^2bundesliga-\d{4}-\d{4}\.json$/.test(f))
    .sort();
  const seasons = files
    .map((f) => ({ file: f, season: loadSeason(path.join(HIST_DIR, f)) }))
    .filter((x) => x.season && x.season.teams.length >= 16 && x.season.fixtures.length >= 250);
  if (!seasons.length) throw new Error('No historical seasons loaded.');

  const grid = buildGrid();
  const maxCombos = Number(process.env.BACKTEST_MAX_COMBOS || grid.length);
  const combos = grid.slice(0, maxCombos);
  const results = [];

  for (let i = 0; i < combos.length; i += 1) {
    const cfg = combos[i];
    let matches = 0;
    let llSum = 0;
    let brierSum = 0;
    let hitSum = 0;
    const aggClassTotal = { H: 0, D: 0, A: 0 };
    const aggClassHit = { H: 0, D: 0, A: 0 };
    const aggEceCount = Array.from({ length: ECE_BINS }, () => 0);
    const aggEceConfSum = Array.from({ length: ECE_BINS }, () => 0);
    const aggEceAccSum = Array.from({ length: ECE_BINS }, () => 0);
    let rankMaeSum = 0;
    let spearmanSum = 0;
    let pairwiseSum = 0;
    let top3HitSum = 0;
    let seasonCount = 0;
    for (const s of seasons) {
      const m = evaluateSeason(s.season, cfg);
      if (m.matches === 0) continue;
      matches += m.matches;
      llSum += m.logLoss * m.matches;
      brierSum += m.brier * m.matches;
      hitSum += m.hitRate * m.matches;
      aggClassTotal.H += m.classTotal.H;
      aggClassTotal.D += m.classTotal.D;
      aggClassTotal.A += m.classTotal.A;
      aggClassHit.H += m.classHit.H;
      aggClassHit.D += m.classHit.D;
      aggClassHit.A += m.classHit.A;
      for (let bi = 0; bi < ECE_BINS; bi += 1) {
        aggEceCount[bi] += m.eceBins.count[bi];
        aggEceConfSum[bi] += m.eceBins.confSum[bi];
        aggEceAccSum[bi] += m.eceBins.accSum[bi];
      }
      rankMaeSum += m.rankMae;
      spearmanSum += m.spearman;
      pairwiseSum += m.pairwiseAcc;
      top3HitSum += m.top3Hit;
      seasonCount += 1;
    }
    if (matches === 0 || seasonCount === 0) continue;

    const classRates = ['H', 'D', 'A']
      .filter((k) => aggClassTotal[k] > 0)
      .map((k) => aggClassHit[k] / aggClassTotal[k]);
    const balancedHitRate = classRates.length
      ? classRates.reduce((a, b) => a + b, 0) / classRates.length
      : 0;

    let ece = 0;
    for (let bi = 0; bi < ECE_BINS; bi += 1) {
      if (!aggEceCount[bi]) continue;
      const conf = aggEceConfSum[bi] / aggEceCount[bi];
      const acc = aggEceAccSum[bi] / aggEceCount[bi];
      ece += (aggEceCount[bi] / matches) * Math.abs(acc - conf);
    }

    const row = {
      cfg,
      matches,
      logLoss: llSum / matches,
      brier: brierSum / matches,
      hitRate: hitSum / matches,
      balancedHitRate,
      ece,
      rankMae: rankMaeSum / seasonCount,
      spearman: spearmanSum / seasonCount,
      pairwiseAcc: pairwiseSum / seasonCount,
      top3Hit: top3HitSum / seasonCount,
    };
    row.score =
      row.logLoss +
      (0.10 * row.rankMae) +
      (0.35 * row.ece) -
      (0.03 * row.balancedHitRate) -
      (0.02 * row.pairwiseAcc) -
      (0.02 * row.spearman) -
      (0.015 * row.top3Hit);
    results.push(row);
    if ((i + 1) % 10 === 0 || i + 1 === combos.length) {
      process.stdout.write(`evaluated ${i + 1}/${combos.length}\r`);
    }
  }
  process.stdout.write('\n');
  results.sort((a, b) => a.score - b.score);
  const best = results[0];
  if (!best) throw new Error('Backtest produced no results.');

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const report = {
    generatedAt: new Date().toISOString(),
    seasons: seasons.map((s) => s.file),
    objective: 'min(logLoss + 0.10*rankMae + 0.35*ECE - 0.03*BalancedHit - 0.02*Pairwise - 0.02*Spearman - 0.015*Top3Hit)',
    minRoundRank: MIN_ROUND_RANK,
    maxRoundRank: MAX_ROUND_RANK,
    tried: results.length,
    best,
    top10: results.slice(0, 10),
    defaults: DEFAULT_MODEL_CONFIG,
  };
  fs.writeFileSync(OUT_REPORT_JSON, JSON.stringify(report, null, 2));
  fs.writeFileSync(OUT_MODEL_CONFIG, JSON.stringify(best.cfg, null, 2));

  const lines = [];
  lines.push('# Backtest & Tuning (2. Bundesliga)');
  lines.push('');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Seasons: ${report.seasons.length}`);
  lines.push(`Objective: ${report.objective}`);
  lines.push('');
  lines.push('## Best Config');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(best.cfg, null, 2));
  lines.push('```');
  lines.push('');
  lines.push(`- LogLoss: ${best.logLoss.toFixed(4)}`);
  lines.push(`- Brier: ${best.brier.toFixed(4)}`);
  lines.push(`- Top-1 Trefferquote (roh): ${(best.hitRate * 100).toFixed(1)}%`);
  lines.push(`- Balanced Trefferquote: ${(best.balancedHitRate * 100).toFixed(1)}%`);
  lines.push(`- ECE (Kalibrierung): ${best.ece.toFixed(4)}`);
  lines.push(`- Spearman (Tabellenrang): ${best.spearman.toFixed(3)}`);
  lines.push(`- Pairwise-Order-Accuracy: ${(best.pairwiseAcc * 100).toFixed(1)}%`);
  lines.push(`- Top3-Set-Hit: ${(best.top3Hit * 100).toFixed(1)}%`);
  lines.push(`- Rank MAE: ${best.rankMae.toFixed(3)}`);
  lines.push(`- Score: ${best.score.toFixed(4)}`);
  lines.push('');
  lines.push('## Top 10');
  lines.push('');
  lines.push('| # | HomeAdv | Form | Tilt | Cap | LogLoss | Brier | HitRate | BalancedHit | ECE | Spearman | Pairwise | Top3Hit | RankMAE | Score |');
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  report.top10.forEach((r, i) => {
    lines.push(`| ${i + 1} | ${r.cfg.homeAdv.toFixed(2)} | ${r.cfg.formWeight.toFixed(2)} | ${r.cfg.powerTilt.toFixed(2)} | ${r.cfg.xgRatioCap.toFixed(2)} | ${r.logLoss.toFixed(4)} | ${r.brier.toFixed(4)} | ${(r.hitRate * 100).toFixed(1)}% | ${(r.balancedHitRate * 100).toFixed(1)}% | ${r.ece.toFixed(4)} | ${r.spearman.toFixed(3)} | ${(r.pairwiseAcc * 100).toFixed(1)}% | ${(r.top3Hit * 100).toFixed(1)}% | ${r.rankMae.toFixed(3)} | ${r.score.toFixed(4)} |`);
  });
  lines.push('');
  lines.push(`Saved \`${path.relative(ROOT, OUT_MODEL_CONFIG)}\` for runtime usage.`);
  fs.writeFileSync(OUT_REPORT_MD, `${lines.join('\n')}\n`);

  console.log(`Best config saved: ${path.relative(ROOT, OUT_MODEL_CONFIG)}`);
  console.log(`Backtest report:   ${path.relative(ROOT, OUT_REPORT_JSON)}`);
  console.log(`Backtest markdown: ${path.relative(ROOT, OUT_REPORT_MD)}`);
}

main();
