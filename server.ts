#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { Hono } = require('hono');
const { serve } = require('@hono/node-server');
const { TEAM_NAME_ALIASES } = require('./team-aliases');
const { loadModelConfig } = require('./model-config');

const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || '0.0.0.0';
const TIME_ZONE = process.env.REFRESH_TZ || 'Europe/Berlin';
const REFRESH_HOUR = Number(process.env.REFRESH_HOUR || 20); // Sunday evening CET/CEST.
const REFRESH_CHECK_MS = Number(process.env.REFRESH_CHECK_MS || 60 * 60 * 1000);
const DEV_AUTORELOAD = process.env.DEV_AUTORELOAD === '1';
const SERVER_BOOT_TS = Date.now();

const DATA_DIR = path.join(__dirname, 'data', 'current-season');
const SUMMARY_PATH = path.join(DATA_DIR, 'prediction-summary.json');
const STATE_PATH = path.join(DATA_DIR, 'refresh-state.json');
const CURRENT_TABLE_PATH = path.join(__dirname, 'data', 'current-season', 'current-table.json');
const REMAINING_FIXTURES_PATH = path.join(DATA_DIR, 'fixtures-remaining.openligadb.json');
const ALL_FIXTURES_PATH = path.join(DATA_DIR, 'fixtures-all.openligadb.json');
const BACKTEST_REPORT_PATH = path.join(__dirname, 'data', 'backtest', 'report.json');

const MODEL_CONFIG = loadModelConfig({ baseDir: __dirname, env: process.env });
const HOME_ADVANTAGE = MODEL_CONFIG.homeAdv;
const FORM_WEIGHT = MODEL_CONFIG.formWeight;
const SCENARIO_SIMS = Number(process.env.SCENARIO_SIMS || 10000);
const POWER_TILT = MODEL_CONFIG.powerTilt;
const XG_RATIO_CAP = MODEL_CONFIG.xgRatioCap;
const DYNAMIC_SIM_REFIT = process.env.DYNAMIC_SIM_REFIT !== '0';
const PI_LEVELS = [80, 90, 95];
const REFRESH_TOKEN = String(process.env.REFRESH_TOKEN || '');
const SNAPSHOT_SIMS = Number(process.env.SNAPSHOT_SIMS || 3000);
const REFRESH_SUMMARY_SIMS = Number(process.env.REFRESH_SUMMARY_SIMS || 30000);
const LIVE_COMPUTE_CACHE_MAX = Number(process.env.LIVE_COMPUTE_CACHE_MAX || 300);

const TEAM_ICON_FALLBACKS = {
  'fc schalke 04': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2009/fussball/vereine/xxl/2.png',
  'sv darmstadt 98': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2016/fussball/vereine/xxl/98_20150723389.png',
  'sv elversberg': 'https://mediadb.kicker.de/2022/fussball/vereine/xxl/118_20220627349.png',
  'sc paderborn 07': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2018/fussball/vereine/xxl/109_20180329773.png',
  'hannover 96': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2009/fussball/vereine/xxl/58_20150226091.png',
  '1 fc kaiserslautern': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2017/fussball/vereine/xxl/37_20161215433.png',
  'hertha bsc': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2024/fussball/vereine/xxl/29_20240220737.png',
  '1 fc nuernberg': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2013/fussball/vereine/xxl/81_20150310408.png',
  'karlsruher sc': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2016/fussball/vereine/xxl/6_20150721308.png',
  'vfl bochum': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2021/fussball/vereine/xxl/8_20200804901.png',
  'arminia bielefeld': 'https://mediadb.kicker.de/2019/fussball/vereine/xxl/10_20191127726.png',
  'fortuna duesseldorf': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2009/fussball/vereine/xxl/13.png',
  'eintracht braunschweig': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2018/fussball/vereine/xxl/41_20190430543.png',
  'holstein kiel': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2021/fussball/vereine/xxl/1297_20210310772.png',
  'preussen muenster': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2020/fussball/vereine/xxl/104_20200531865.png',
  '1 fc magdeburg': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2024/fussball/vereine/xxl/128_20240201949.png',
  'dynamo dresden': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2015/fussball/vereine/xxl/65_20150401670.png',
  'spvgg greuther fuerth': 'https://derivates.kicker.de/image/fetch/w_30%2Ch_30%2Cc_fit%2Cq_auto:best/https://mediadb.kicker.de/2025/fussball/vereine/xxl/82_20240808868.png'
};

const TEAM_COLOR_OVERRIDES = {
  'fc schalke 04': '#004b97',
  'sv darmstadt 98': '#0d3b66',
  'sv elversberg': '#111827',
  'sc paderborn 07': '#0ea5e9',
  'hannover 96': '#15803d',
  '1 fc kaiserslautern': '#b91c1c',
  'hertha bsc': '#1d4ed8',
  '1 fc nuernberg': '#991b1b',
  'karlsruher sc': '#2563eb',
  'vfl bochum': '#0f766e',
  'arminia bielefeld': '#0f172a',
  'fortuna duesseldorf': '#dc2626',
  'eintracht braunschweig': '#f59e0b',
  'holstein kiel': '#2563eb',
  'preussen muenster': '#166534',
  '1 fc magdeburg': '#1d4ed8',
  'dynamo dresden': '#f59e0b',
  'spvgg greuther fuerth': '#15803d'
};
const FORCE_FALLBACK_ICON_TEAMS = new Set(['sv elversberg', 'arminia bielefeld']);

let refreshRunning = false;
const LIVE_COMPUTE_CACHE = new Map();

function berlinNowParts(now = new Date()) {
  const dtf = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = Object.fromEntries(
    dtf
      .formatToParts(now)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value])
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    weekday: parts.weekday, // Mon..Sun
  };
}

function isoWeekKeyFromLocalDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const tmp = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getCurrentWeekKey() {
  const p = berlinNowParts();
  return isoWeekKeyFromLocalDate(p.year, p.month, p.day);
}

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function generateBaselineSummaryDoc(currentTable, remainingFixtures) {
  const { lowQ, highQ } = piBounds(95);
  const summaryRows = simulateSummaryFromSnapshot(
    currentTable || [],
    remainingFixtures || [],
    null,
    'none',
    null,
    REFRESH_SUMMARY_SIMS,
    lowQ,
    highQ
  ).map((r) => ({
    ...r,
    // Keep compatibility with older report consumers.
    p05: r.pLow,
    p95: r.pHigh,
  }));
  return {
    generatedAt: new Date().toISOString(),
    sims: REFRESH_SUMMARY_SIMS,
    sourceTable: path.relative(__dirname, CURRENT_TABLE_PATH),
    sourceFixtures: path.relative(__dirname, REMAINING_FIXTURES_PATH),
    summary: summaryRows,
  };
}

function tryWriteBaselineSummaryFromFiles() {
  const currentTable = readJson(CURRENT_TABLE_PATH, null);
  const remainingFixtures = readJson(REMAINING_FIXTURES_PATH, null);
  if (!Array.isArray(currentTable) || currentTable.length === 0) {
    throw new Error(`Missing/invalid table data at ${CURRENT_TABLE_PATH}`);
  }
  if (!Array.isArray(remainingFixtures)) {
    throw new Error(`Missing/invalid fixtures data at ${REMAINING_FIXTURES_PATH}`);
  }
  const doc = generateBaselineSummaryDoc(currentTable, remainingFixtures);
  writeJson(SUMMARY_PATH, doc);
  return doc;
}

function shouldRefreshNow() {
  const now = berlinNowParts();
  const currentWeek = isoWeekKeyFromLocalDate(now.year, now.month, now.day);
  const state = readJson(STATE_PATH, {});
  const lastWeek = state.lastRefreshWeek || null;

  if (lastWeek === currentWeek) return false;

  // Preferred window: Sunday evening (after likely final match window).
  if (now.weekday === 'Sun' && now.hour >= REFRESH_HOUR) return true;

  // Catch-up behavior: if app was down on Sunday, refresh on next startup/check.
  if (now.weekday !== 'Sun') return true;

  return false;
}

function runRefresh(reason = 'scheduled') {
  if (refreshRunning) return;
  refreshRunning = true;
  const startedAt = new Date().toISOString();
  console.log(`[refresh] start (${reason}) ${startedAt}`);

  exec('npm run -s fetch:remaining', { cwd: __dirname, env: process.env }, (error, stdout, stderr) => {
    const finishedAt = new Date().toISOString();
    let ok = !error;
    let extraError = null;
    if (ok) {
      try {
        tryWriteBaselineSummaryFromFiles();
      } catch (e) {
        ok = false;
        extraError = String(e && e.message ? e.message : e);
      }
    }
    const week = getCurrentWeekKey();
    writeJson(STATE_PATH, {
      lastRefreshWeek: ok ? week : readJson(STATE_PATH, {}).lastRefreshWeek || null,
      lastAttemptAt: startedAt,
      lastFinishedAt: finishedAt,
      lastStatus: ok ? 'ok' : 'error',
      lastError: error ? String(error.message || error) : extraError,
      lastStdoutTail: (stdout || '').split('\n').slice(-20),
      lastStderrTail: (stderr || '').split('\n').slice(-20),
    });

    if (ok) {
      LIVE_COMPUTE_CACHE.clear();
      console.log(`[refresh] success ${finishedAt}`);
    } else {
      console.error(`[refresh] failed ${finishedAt}\n${stderr || error.message}`);
    }
    refreshRunning = false;
  });
}

function fmtPct(x) {
  return `${(Number(x) * 100).toFixed(1)}%`;
}

function fmtDateTimeDE(isoOrDate) {
  if (!isoOrDate) return 'n/a';
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate);
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

function parseMatchdayLabel(roundLabel) {
  const m = String(roundLabel || '').match(/(\d+)\.\s*Spieltag/i);
  return m ? Number(m[1]) : null;
}

function pctBar(prob) {
  const clamped = Math.max(0, Math.min(1, prob));
  return `<div style="background:#d6d6d6;height:10px;border-radius:999px;overflow:hidden;width:100%;max-width:180px;">
    <div style="width:${(clamped * 100).toFixed(1)}%;height:10px;background:#1559c2;"></div>
  </div>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function piBounds(level) {
  const n = Number(level);
  const l = PI_LEVELS.includes(n) ? n : 95;
  const alpha = (1 - (l / 100)) / 2;
  return { level: l, lowQ: alpha, highQ: 1 - alpha };
}

function hashSeed(input) {
  const s = String(input || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let t = (seed >>> 0) || 1;
  return function next() {
    t += 0x6D2B79F5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function withSeededRandom(seedKey, fn) {
  const prevRandom = Math.random;
  const rand = mulberry32(hashSeed(seedKey));
  Math.random = () => rand();
  try {
    return fn();
  } finally {
    Math.random = prevRandom;
  }
}

function getCachedLiveCompute(cacheKey, computeFn) {
  if (LIVE_COMPUTE_CACHE.has(cacheKey)) return LIVE_COMPUTE_CACHE.get(cacheKey);
  const value = computeFn();
  LIVE_COMPUTE_CACHE.set(cacheKey, value);
  if (LIVE_COMPUTE_CACHE.size > LIVE_COMPUTE_CACHE_MAX) {
    const oldest = LIVE_COMPUTE_CACHE.keys().next().value;
    LIVE_COMPUTE_CACHE.delete(oldest);
  }
  return value;
}

function rankCurrentTable(tableRows) {
  return [...tableRows].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const gdA = a.gf - a.ga;
    const gdB = b.gf - b.ga;
    if (gdB !== gdA) return gdB - gdA;
    if (b.gf !== a.gf) return b.gf - a.gf;
    return a.team.localeCompare(b.team);
  });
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

function canonicalTeamName(rawName, canonicalList) {
  const n = normalizeTeamName(rawName);
  const direct = canonicalList.find((t) => normalizeTeamName(t) === n);
  if (direct) return direct;
  return TEAM_NAME_ALIASES[n] || null;
}

function teamKey(name) {
  return normalizeTeamName(name).replace(/\bfc\b/g, 'fc').replace(/\s+/g, ' ').trim();
}

function normalizeIconUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return null;
  const httpsIdx = url.indexOf('/https://');
  if (httpsIdx >= 0) return url.slice(httpsIdx + 1);
  const httpIdx = url.indexOf('/http://');
  if (httpIdx >= 0) return url.slice(httpIdx + 1);
  return url;
}

function buildTeamStrengths(currentTable, allFixtures = null) {
  if (!Array.isArray(currentTable) || currentTable.length === 0) return new Map();
  const totalPlayed = currentTable.reduce((s, t) => s + Number(t.played || 0), 0);
  const totalGoals = currentTable.reduce((s, t) => s + Number(t.gf || 0), 0);
  const totalDraws = currentTable.reduce((s, t) => s + Number(t.drawn || 0), 0) / 2;
  const totalMatches = totalPlayed / 2;
  const avgGoalsPerTeamGameRaw = totalPlayed > 0 ? (totalGoals / totalPlayed) : 0;
  const avgGoalsPerTeamGame = Number.isFinite(avgGoalsPerTeamGameRaw) && avgGoalsPerTeamGameRaw > 0 ? avgGoalsPerTeamGameRaw : 1.35;
  const drawRate = totalMatches > 0 ? totalDraws / totalMatches : 0.27;

  const rows = currentTable.map((t) => {
    const played = Number(t.played || 0);
    const gf = Number(t.gf || 0);
    const ga = Number(t.ga || 0);
    const points = Number(t.points || 0);
    const gfpg = played > 0 ? gf / played : 0;
    const gapg = played > 0 ? ga / played : 0;
    const ppg = played > 0 ? points / played : 0;
    const gdpg = played > 0 ? (gf - ga) / played : 0;
    return { ...t, played, gfpg, gapg, ppg, gdpg };
  });

  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const std = (arr) => {
    const m = mean(arr);
    const v = mean(arr.map((x) => (x - m) ** 2));
    return Math.sqrt(v) || 1;
  };

  const meanPpg = mean(rows.map((r) => r.ppg));
  const stdPpg = std(rows.map((r) => r.ppg));
  const meanGdpg = mean(rows.map((r) => r.gdpg));
  const stdGdpg = std(rows.map((r) => r.gdpg));

  const teamNames = rows.map((r) => r.team);
  const splitMap = new Map(teamNames.map((t) => [t, { hp: 0, hg: 0, hga: 0, ap: 0, ag: 0, aga: 0 }]));
  if (Array.isArray(allFixtures)) {
    const normalized = canonicalizeAllFixtures(allFixtures, teamNames)
      .filter((f) => f.finished && f.homeGoals !== null && f.awayGoals !== null);
    for (const f of normalized) {
      if (!splitMap.has(f.home) || !splitMap.has(f.away)) continue;
      const hs = splitMap.get(f.home);
      const as = splitMap.get(f.away);
      hs.hp += 1;
      hs.hg += f.homeGoals;
      hs.hga += f.awayGoals;
      as.ap += 1;
      as.ag += f.awayGoals;
      as.aga += f.homeGoals;
    }
  }
  const totalHomePlayed = [...splitMap.values()].reduce((s, x) => s + x.hp, 0);
  const totalAwayPlayed = [...splitMap.values()].reduce((s, x) => s + x.ap, 0);
  const totalHomeGoals = [...splitMap.values()].reduce((s, x) => s + x.hg, 0);
  const totalAwayGoals = [...splitMap.values()].reduce((s, x) => s + x.ag, 0);
  const avgHomeGoals = totalHomePlayed > 0 ? (totalHomeGoals / totalHomePlayed) : (avgGoalsPerTeamGame * HOME_ADVANTAGE);
  const avgAwayGoals = totalAwayPlayed > 0 ? (totalAwayGoals / totalAwayPlayed) : (avgGoalsPerTeamGame / HOME_ADVANTAGE);

  const byTeam = new Map();
  for (const t of rows) {
    const gfpg = t.gfpg;
    const gapg = t.gapg;
    const attRaw = gfpg / avgGoalsPerTeamGame;
    const defRaw = gapg / avgGoalsPerTeamGame;
    const shrink = t.played / (t.played + 8);
    const att = 1 + ((FORM_WEIGHT * attRaw + (1 - FORM_WEIGHT)) - 1) * shrink;
    const def = 1 + ((FORM_WEIGHT * defRaw + (1 - FORM_WEIGHT)) - 1) * shrink;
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
      baseGoals: avgGoalsPerTeamGame,
      power
    });
  }
  byTeam.meta = { drawRate, avgGoalsPerTeamGame };
  return byTeam;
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
  if (total <= 0) return { pHome: 0, pDraw: 0, pAway: 0 };
  let h = pHome / total;
  let d = pDraw / total;
  let a = pAway / total;

  // Calibrate draw probability slightly upward for balanced fixtures.
  const closeness = Math.exp(-Math.abs(lambdaHome - lambdaAway));
  const drawBoost = 0.08 * closeness;
  const transferable = Math.max(0, Math.min(drawBoost, h + a - 0.02));
  if (transferable > 0) {
    const shareH = h / (h + a || 1);
    const shareA = a / (h + a || 1);
    h -= transferable * shareH;
    a -= transferable * shareA;
    d += transferable;
  }
  return { pHome: h, pDraw: d, pAway: a };
}

function adjustedXG(hs, as) {
  const rawTilt = Math.exp(POWER_TILT * (hs.power - as.power));
  const tilt = Math.max(1 / XG_RATIO_CAP, Math.min(XG_RATIO_CAP, rawTilt));
  const baseGoals = Number.isFinite(Number(hs.baseGoals))
    ? Number(hs.baseGoals)
    : (Number.isFinite(Number(as.baseGoals)) ? Number(as.baseGoals) : 1.35);
  const xgHome = Math.max(0.05, (baseGoals * HOME_ADVANTAGE) * (hs.attHome || hs.att) * (as.defAway || as.def) * tilt);
  const xgAway = Math.max(0.05, (baseGoals / HOME_ADVANTAGE) * (as.attAway || as.att) * (hs.defHome || hs.def) / tilt);
  return { xgHome, xgAway, tilt };
}

function forcedOutcomeByScenario(scenario, isHome) {
  const forced = scenarioOutcomeForTeam(scenario, isHome);
  if (forced === 'win') return isHome
    ? { pHome: 1, pDraw: 0, pAway: 0, xgHome: 2, xgAway: 0 }
    : { pHome: 0, pDraw: 0, pAway: 1, xgHome: 0, xgAway: 2 };
  if (forced === 'lose') return isHome
    ? { pHome: 0, pDraw: 0, pAway: 1, xgHome: 0, xgAway: 2 }
    : { pHome: 1, pDraw: 0, pAway: 0, xgHome: 2, xgAway: 0 };
  if (forced === 'draw') return { pHome: 0, pDraw: 1, pAway: 0, xgHome: 1, xgAway: 1 };
  return null;
}

function getNextMatchPredictions(currentTable, fixtures, allFixtures = null, selectedTeam = null, scenario = null, applyScenario = false, overrideMap = null) {
  if (!Array.isArray(currentTable) || !Array.isArray(fixtures)) return [];
  const strengths = buildTeamStrengths(currentTable, allFixtures);
  const teams = currentTable.map((t) => t.team);
  const upcoming = [...fixtures]
    .filter((m) => m && m.homeTeam && m.awayTeam)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  return upcoming
    .map((m) => {
      const home = canonicalTeamName(m.homeTeam, teams);
      const away = canonicalTeamName(m.awayTeam, teams);
      if (!home || !away) return null;
      const hs = strengths.get(home);
      const as = strengths.get(away);
      if (!hs || !as) return null;
      const homeGoals = Number.isFinite(Number(m.homeGoals)) ? Number(m.homeGoals) : null;
      const awayGoals = Number.isFinite(Number(m.awayGoals)) ? Number(m.awayGoals) : null;
      // Some feeds contain placeholder 0:0 values for not-yet-played matches.
      // Use the explicit finished flag to avoid misclassifying future fixtures.
      const finished = Boolean(m.finished);
      const isHome = home === selectedTeam;
      const isAway = away === selectedTeam;
      let forced = null;
      if (!finished && applyScenario && (isHome || isAway) && scenario) {
        forced = forcedOutcomeByScenario(scenario, isHome);
      }
      if (!finished) {
        const forcedSingle = getOverrideForFixture({
          round: m.round,
          roundNum: parseMatchdayLabel(m.round),
          home,
          away
        }, overrideMap);
        if (forcedSingle) forced = forcedSingle;
      }
      const model = forced || (() => {
        const { xgHome, xgAway } = adjustedXG(hs, as);
        const probs = matchProbabilities(xgHome, xgAway);
        return { ...probs, xgHome, xgAway };
      })();
      const actualOutcome = finished && homeGoals !== null && awayGoals !== null
        ? (
          homeGoals > awayGoals
            ? 'H'
            : awayGoals > homeGoals
              ? 'A'
              : 'D'
        )
        : null;
      return {
        round: m.roundName || (m.round ? `${m.round}. Spieltag` : 'Spieltag'),
        date: m.date,
        home,
        away,
        finished,
        homeGoals,
        awayGoals,
        actualOutcome,
        xgHome: model.xgHome,
        xgAway: model.xgAway,
        pHome: model.pHome,
        pDraw: model.pDraw,
        pAway: model.pAway,
      };
    })
    .filter(Boolean);
}

function renderDelta(expectedPos, currentPos) {
  const delta = currentPos - expectedPos;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}`;
}

function trendSymbol(delta) {
  if (delta > 0.25) return { icon: '▲', cls: 'text-emerald-600' };
  if (delta < -0.25) return { icon: '▼', cls: 'text-rose-600' };
  return { icon: '•', cls: 'text-slate-500' };
}

function canonicalizeFixtures(fixtures, teams) {
  return (fixtures || [])
    .map((m) => {
      const home = canonicalTeamName(m.homeTeam, teams);
      const away = canonicalTeamName(m.awayTeam, teams);
      if (!home || !away) return null;
      return {
        matchId: m.matchId || m.matchID || null,
        round: m.roundName || (m.round ? `${m.round}. Spieltag` : 'Spieltag'),
        roundNum: extractRoundNumber(m.round || m.roundName),
        date: m.date || null,
        home,
        away,
      };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

function fixtureKey(roundNum, home, away) {
  return `${roundNum || 0}|${home || ''}|${away || ''}`;
}

function forcedOutcomeByAbsoluteResult(resultCode) {
  if (resultCode === 'H') return { pHome: 1, pDraw: 0, pAway: 0, xgHome: 2, xgAway: 0 };
  if (resultCode === 'A') return { pHome: 0, pDraw: 0, pAway: 1, xgHome: 0, xgAway: 2 };
  if (resultCode === 'D') return { pHome: 0, pDraw: 1, pAway: 0, xgHome: 1, xgAway: 1 };
  return null;
}

function getOverrideForFixture(fixture, overrideMap) {
  if (!overrideMap || !(overrideMap instanceof Map) || overrideMap.size === 0) return null;
  const key = fixtureKey(fixture.roundNum || fixture.round, fixture.home, fixture.away);
  const res = overrideMap.get(key);
  if (!res) return null;
  return forcedOutcomeByAbsoluteResult(res);
}

function parseOverrideEntries(entries) {
  const map = new Map();
  const keyPattern = /^\d{1,2}\|[^|<>"'`]{1,80}\|[^|<>"'`]{1,80}$/;
  for (const e of entries || []) {
    const s = String(e || '');
    if (s.length > 220) continue;
    const i = s.lastIndexOf(':');
    if (i <= 0) continue;
    const key = s.slice(0, i);
    const result = s.slice(i + 1);
    if (!key) continue;
    if (!keyPattern.test(key)) continue;
    if (!['H', 'D', 'A'].includes(result)) continue;
    map.set(key, result);
  }
  return map;
}

function toOverrideEntries(map) {
  return [...(map || new Map()).entries()].map(([k, v]) => `${k}:${v}`);
}

function buildOverrideHref(baseParams, overrideMap, key, result) {
  const m = new Map(overrideMap);
  if (result === 'none') m.delete(key);
  else m.set(key, result);
  return buildPageHref(baseParams, m);
}

function buildPageHref(baseParams, overrideMap) {
  const qs = new URLSearchParams();
  Object.entries(baseParams).forEach(([k, v]) => {
    if (v !== null && v !== undefined && String(v) !== '') qs.set(k, String(v));
  });
  for (const entry of toOverrideEntries(overrideMap)) qs.append('ov', entry);
  return `/?${qs.toString()}`;
}

function poissonSample(lambda) {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= Math.random();
  } while (p > L);
  return k - 1;
}

function scenarioOutcomeForTeam(scenario, isHome) {
  if (scenario === 'win_all') return 'win';
  if (scenario === 'lose_all') return 'lose';
  if (scenario === 'draw_all') return 'draw';
  if (scenario === 'win_home_draw_away') return isHome ? 'win' : 'draw';
  return null;
}

function sortStandingRows(rows) {
  return [...rows].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const gdA = a.gf - a.ga;
    const gdB = b.gf - b.ga;
    if (gdB !== gdA) return gdB - gdA;
    if (b.gf !== a.gf) return b.gf - a.gf;
    return a.team.localeCompare(b.team);
  });
}

function scenarioSimulation(currentTable, fixtures, allFixtures, selectedTeam, scenario, overrideMap = null, sims = SCENARIO_SIMS, lowQ = 0.025, highQ = 0.975) {
  if (!selectedTeam || !scenario || scenario === 'none') return null;
  const strengths = buildTeamStrengths(currentTable, allFixtures);
  const teams = currentTable.map((t) => ({ ...t }));
  const teamNames = teams.map((t) => t.team);
  const canonicalFixtures = canonicalizeFixtures(fixtures, teamNames);
  const posResults = [];
  const ptsResults = [];
  let top2 = 0;
  let top3 = 0;
  let bottom3 = 0;

  for (let i = 0; i < sims; i += 1) {
    const rows = teams.map((t) => ({ ...t }));
    const byName = new Map(rows.map((t) => [t.team, t]));

    for (const f of canonicalFixtures) {
      const home = byName.get(f.home);
      const away = byName.get(f.away);
      const hs = strengths.get(f.home);
      const as = strengths.get(f.away);
      if (!home || !away || !hs || !as) continue;

      let gHome;
      let gAway;
      const teamIsHome = f.home === selectedTeam;
      const teamIsAway = f.away === selectedTeam;
      const forced = (teamIsHome || teamIsAway) ? scenarioOutcomeForTeam(scenario, teamIsHome) : null;
      const forcedSingle = getOverrideForFixture(f, overrideMap);

      if (forcedSingle) {
        gHome = forcedSingle.xgHome;
        gAway = forcedSingle.xgAway;
      } else if (forced === 'win') {
        gHome = teamIsHome ? 2 : 0;
        gAway = teamIsHome ? 0 : 2;
      } else if (forced === 'lose') {
        gHome = teamIsHome ? 0 : 2;
        gAway = teamIsHome ? 2 : 0;
      } else if (forced === 'draw') {
        gHome = 1;
        gAway = 1;
      } else {
        const { xgHome, xgAway } = adjustedXG(hs, as);
        gHome = poissonSample(xgHome);
        gAway = poissonSample(xgAway);
      }

      home.gf += gHome;
      home.ga += gAway;
      away.gf += gAway;
      away.ga += gHome;
      if (gHome > gAway) home.points += 3;
      else if (gAway > gHome) away.points += 3;
      else {
        home.points += 1;
        away.points += 1;
      }
    }

    const ranked = sortStandingRows(rows);
    const idx = ranked.findIndex((r) => r.team === selectedTeam);
    if (idx >= 0) {
      const pos = idx + 1;
      const pts = ranked[idx].points;
      posResults.push(pos);
      ptsResults.push(pts);
      if (pos <= 2) top2 += 1;
      if (pos <= 3) top3 += 1;
      if (pos >= 16) bottom3 += 1;
    }
  }

  if (!posResults.length) return null;
  ptsResults.sort((a, b) => a - b);
  const avgPts = ptsResults.reduce((a, b) => a + b, 0) / ptsResults.length;
  const bestPos = Math.min(...posResults);
  const worstPos = Math.max(...posResults);
  const likelyPos = posResults
    .reduce((acc, p) => {
      acc[p] = (acc[p] || 0) + 1;
      return acc;
    }, {});
  const likelyTop = Object.entries(likelyPos)
    .map(([k, v]) => ({ pos: Number(k), p: v / posResults.length }))
    .sort((a, b) => b.p - a.p)
    .slice(0, 3);

  return {
    sims: posResults.length,
    avgPts,
    pLow: ptsResults[Math.floor(lowQ * (ptsResults.length - 1))],
    pHigh: ptsResults[Math.floor(highQ * (ptsResults.length - 1))],
    bestPos,
    worstPos,
    pTop2: top2 / posResults.length,
    pTop3: top3 / posResults.length,
    pBottom3: bottom3 / posResults.length,
    likelyTop,
  };
}

function positionQuantile(positions, q) {
  if (!Array.isArray(positions) || positions.length === 0) return null;
  const sorted = [...positions].sort((a, b) => a.position - b.position);
  let cum = 0;
  for (const p of sorted) {
    cum += p.prob || 0;
    if (cum >= q) return p.position;
  }
  return sorted[sorted.length - 1].position;
}

function scenarioLabel(scenario) {
  const labels = {
    win_all: 'Alle Spiele gewinnen',
    lose_all: 'Alle Spiele verlieren',
    draw_all: 'Alle Spiele remis',
    win_home_draw_away: 'Heim gewinnen, auswärts remis',
  };
  return labels[scenario] || scenario;
}

function extractRoundNumber(roundLabelOrNum) {
  if (Number.isFinite(Number(roundLabelOrNum))) return Number(roundLabelOrNum);
  const m = String(roundLabelOrNum || '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

function canonicalizeAllFixtures(fixtures, teams) {
  return (fixtures || [])
    .map((m) => {
      const home = canonicalTeamName(m.homeTeam, teams);
      const away = canonicalTeamName(m.awayTeam, teams);
      const round = extractRoundNumber(m.round || m.roundName);
      if (!home || !away || !round) return null;
      return {
        round,
        date: m.date || null,
        finished: Boolean(m.finished),
        home,
        away,
        homeGoals: Number.isFinite(Number(m.homeGoals)) ? Number(m.homeGoals) : null,
        awayGoals: Number.isFinite(Number(m.awayGoals)) ? Number(m.awayGoals) : null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.round !== b.round) return a.round - b.round;
      return String(a.date || '').localeCompare(String(b.date || ''));
    });
}

function groupFixturesByRound(fixtures) {
  const byRound = new Map();
  for (const f of fixtures || []) {
    const rawRound = (f && (f.roundNum ?? f.round)) ?? 0;
    const r = Number.isFinite(Number(rawRound)) ? Number(rawRound) : extractRoundNumber(rawRound);
    if (!Number.isFinite(r) || r <= 0) continue;
    if (!byRound.has(r)) byRound.set(r, []);
    byRound.get(r).push(f);
  }
  return byRound;
}

function initStandingsFromTeams(teams) {
  const rows = new Map();
  for (const t of teams) {
    rows.set(t, { team: t, points: 0, gf: 0, ga: 0, played: 0, won: 0, drawn: 0, lost: 0 });
  }
  return rows;
}

function applyResult(rows, home, away, gHome, gAway) {
  const h = rows.get(home);
  const a = rows.get(away);
  if (!h || !a) return;
  h.played += 1;
  a.played += 1;
  h.gf += gHome;
  h.ga += gAway;
  a.gf += gAway;
  a.ga += gHome;
  if (gHome > gAway) {
    h.points += 3;
    h.won += 1;
    a.lost += 1;
  } else if (gAway > gHome) {
    a.points += 3;
    a.won += 1;
    h.lost += 1;
  } else {
    h.points += 1;
    a.points += 1;
    h.drawn += 1;
    a.drawn += 1;
  }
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

function percentile(sortedValues, q) {
  if (!sortedValues.length) return null;
  const idx = Math.max(0, Math.min(sortedValues.length - 1, Math.floor((sortedValues.length - 1) * q)));
  return sortedValues[idx];
}

function getMaxFinishedRound(allFixtures, teams) {
  const fxs = canonicalizeAllFixtures(allFixtures, teams);
  return Math.max(0, ...fxs.filter((f) => f.finished).map((f) => f.round));
}

function buildSnapshotTable(currentTable, allFixtures, snapshotMd) {
  const teams = currentTable.map((t) => t.team);
  const rows = initStandingsFromTeams(teams);
  const fxs = canonicalizeAllFixtures(allFixtures, teams)
    .filter((f) => f.finished && f.round <= snapshotMd && f.homeGoals !== null && f.awayGoals !== null)
    .sort((a, b) => a.round - b.round);

  for (const f of fxs) applyResult(rows, f.home, f.away, f.homeGoals, f.awayGoals);
  return rankRows(rows);
}

function buildFutureFixturesForSnapshot(currentTable, allFixtures, snapshotMd) {
  const teams = currentTable.map((t) => t.team);
  return canonicalizeAllFixtures(allFixtures, teams)
    .filter((f) => f.round > snapshotMd)
    .map((f) => ({
      matchId: f.matchId || null,
      round: f.round,
      roundName: `${f.round}. Spieltag`,
      date: f.date || null,
      homeTeam: f.home,
      awayTeam: f.away,
      homeIcon: f.homeIcon || null,
      awayIcon: f.awayIcon || null,
      finished: f.finished,
      homeGoals: f.homeGoals,
      awayGoals: f.awayGoals
    }));
}

function simulateSummaryFromSnapshot(snapshotTable, futureFixtures, selectedTeam, scenario, overrideMap = null, sims = SNAPSHOT_SIMS, lowQ = 0.025, highQ = 0.975) {
  const teams = snapshotTable.map((t) => t.team);
  const fixtures = canonicalizeFixtures(futureFixtures, teams);
  const byRound = groupFixturesByRound(fixtures);
  const rounds = [...byRound.keys()].sort((a, b) => a - b);
  const posCounts = new Map();
  const pointSamples = new Map();
  for (const t of teams) {
    posCounts.set(t, Array(teams.length).fill(0));
    pointSamples.set(t, []);
  }

  for (let s = 0; s < sims; s += 1) {
    const rows = snapshotTable.map((t) => ({ ...t }));
    const byTeam = new Map(rows.map((t) => [t.team, t]));

    for (const md of rounds) {
      const strengths = DYNAMIC_SIM_REFIT ? buildTeamStrengths([...byTeam.values()]) : buildTeamStrengths(snapshotTable);
      for (const f of (byRound.get(md) || [])) {
        const home = byTeam.get(f.home);
        const away = byTeam.get(f.away);
        const hs = strengths.get(f.home);
        const as = strengths.get(f.away);
        if (!home || !away || !hs || !as) continue;

        const isHome = f.home === selectedTeam;
        const isAway = f.away === selectedTeam;
        const forcedScenario = (isHome || isAway) ? forcedOutcomeByScenario(scenario, isHome) : null;
        const forcedSingle = getOverrideForFixture(f, overrideMap);

        let gHome;
        let gAway;
        if (forcedSingle) {
          gHome = forcedSingle.xgHome;
          gAway = forcedSingle.xgAway;
        } else if (forcedScenario) {
          gHome = forcedScenario.xgHome;
          gAway = forcedScenario.xgAway;
        } else {
          const { xgHome, xgAway } = adjustedXG(hs, as);
          gHome = poissonSample(xgHome);
          gAway = poissonSample(xgAway);
        }

        home.played += 1;
        away.played += 1;
        home.gf += gHome;
        home.ga += gAway;
        away.gf += gAway;
        away.ga += gHome;
        if (gHome > gAway) home.points += 3;
        else if (gAway > gHome) away.points += 3;
        else {
          home.points += 1;
          away.points += 1;
        }
      }
    }

    const ranked = sortStandingRows(rows);
    ranked.forEach((r, idx) => {
      posCounts.get(r.team)[idx] += 1;
      pointSamples.get(r.team).push(r.points);
    });
  }

  const summary = teams.map((team) => {
    const counts = posCounts.get(team);
    const samples = pointSamples.get(team).slice().sort((a, b) => a - b);
    const p = (i) => counts[i] / sims;
    return {
      team,
      avgPoints: samples.reduce((a, b) => a + b, 0) / samples.length,
      pLow: percentile(samples, lowQ),
      p50: percentile(samples, 0.50),
      pHigh: percentile(samples, highQ),
      p1: p(0),
      pTop2: p(0) + p(1),
      pTop3: p(0) + p(1) + p(2),
      p16: p(15),
      p17_18: p(16) + p(17),
      pBottom3: p(15) + p(16) + p(17),
      positions: counts.map((c, i) => ({ position: i + 1, prob: c / sims }))
    };
  });
  return summary;
}

function getActualPositionHistory(currentTable, allFixtures) {
  const teams = currentTable.map((t) => t.team);
  const fxs = canonicalizeAllFixtures(allFixtures, teams).filter((f) => f.finished && f.homeGoals !== null && f.awayGoals !== null);
  const currentMd = Math.max(0, ...fxs.map((f) => f.round));
  const byMd = new Map();

  const rows = initStandingsFromTeams(teams);
  for (let md = 1; md <= currentMd; md += 1) {
    for (const f of fxs.filter((x) => x.round === md)) {
      applyResult(rows, f.home, f.away, f.homeGoals, f.awayGoals);
    }
    const ranked = rankRows(rows);
    byMd.set(md, new Map(ranked.map((r, idx) => [r.team, idx + 1])));
  }
  return { byMd, currentMd };
}

function getProjectedPositionHistory(currentTable, allFixtures, startMd, selectedTeam = null, scenario = null, applyScenario = false, overrideMap = null) {
  const teams = currentTable.map((t) => t.team);
  const fxs = canonicalizeAllFixtures(allFixtures, teams).filter((f) => f.round > startMd);
  const byRound = groupFixturesByRound(fxs);
  const byMd = new Map();

  const rows = new Map(currentTable.map((t) => [t.team, { ...t }]));
  const maxMd = Math.max(startMd, ...fxs.map((f) => f.round), 34);
  for (let md = startMd + 1; md <= maxMd; md += 1) {
    const strengths = DYNAMIC_SIM_REFIT ? buildTeamStrengths([...rows.values()]) : buildTeamStrengths(currentTable, allFixtures);
    for (const f of (byRound.get(md) || [])) {
      const hs = strengths.get(f.home);
      const as = strengths.get(f.away);
      if (!hs || !as) continue;
      const h = rows.get(f.home);
      const a = rows.get(f.away);
      const isHome = f.home === selectedTeam;
      const isAway = f.away === selectedTeam;
      const forced = (applyScenario && (isHome || isAway) && scenario)
        ? forcedOutcomeByScenario(scenario, isHome)
        : null;
      const forcedSingle = getOverrideForFixture(f, overrideMap);
      const applied = forcedSingle || forced;
      const { xgHome, xgAway } = applied || adjustedXG(hs, as);
      const probs = applied || matchProbabilities(xgHome, xgAway);
      h.played += 1;
      a.played += 1;
      h.gf += xgHome;
      h.ga += xgAway;
      a.gf += xgAway;
      a.ga += xgHome;
      h.points += (3 * probs.pHome) + probs.pDraw;
      a.points += (3 * probs.pAway) + probs.pDraw;
    }
    const ranked = rankRows(rows);
    byMd.set(md, new Map(ranked.map((r, idx) => [r.team, idx + 1])));
  }
  return { byMd, maxMd };
}

function getSelectedTeamPIByMatchday(currentTable, allFixtures, selectedTeam, startMd, scenario = null, applyScenario = false, overrideMap = null, sims = 1500, lowQ = 0.025, highQ = 0.975) {
  if (!selectedTeam) return { pLow: new Map(), pHigh: new Map(), maxMd: Math.max(34, startMd || 0) };
  const teams = currentTable.map((t) => t.team);
  const fxs = canonicalizeAllFixtures(allFixtures, teams).filter((f) => f.round > startMd);
  const byRound = groupFixturesByRound(fxs);
  const maxMd = Math.max(startMd, ...fxs.map((f) => f.round), 34);
  const byMdSamples = new Map();
  for (let md = startMd + 1; md <= maxMd; md += 1) byMdSamples.set(md, []);

  for (let s = 0; s < sims; s += 1) {
    const rows = new Map(currentTable.map((t) => [t.team, { ...t }]));
    for (let md = startMd + 1; md <= maxMd; md += 1) {
      const strengths = DYNAMIC_SIM_REFIT ? buildTeamStrengths([...rows.values()]) : buildTeamStrengths(currentTable, allFixtures);
      for (const f of (byRound.get(md) || [])) {
        const hs = strengths.get(f.home);
        const as = strengths.get(f.away);
        if (!hs || !as) continue;
        const isHome = f.home === selectedTeam;
        const isAway = f.away === selectedTeam;
        const forced = (applyScenario && (isHome || isAway) && scenario)
          ? forcedOutcomeByScenario(scenario, isHome)
          : null;
        const forcedSingle = getOverrideForFixture(f, overrideMap);
        let gHome;
        let gAway;
        if (forcedSingle || forced) {
          const use = forcedSingle || forced;
          gHome = use.xgHome;
          gAway = use.xgAway;
        } else {
          const { xgHome, xgAway } = adjustedXG(hs, as);
          gHome = poissonSample(xgHome);
          gAway = poissonSample(xgAway);
        }
        applyResult(rows, f.home, f.away, gHome, gAway);
      }
      const ranked = rankRows(rows);
      const pos = ranked.findIndex((r) => r.team === selectedTeam) + 1;
      if (pos > 0) byMdSamples.get(md).push(pos);
    }
  }

  const pLow = new Map();
  const pHigh = new Map();
  for (const [md, arr] of byMdSamples.entries()) {
    if (!arr.length) continue;
    arr.sort((a, b) => a - b);
    pLow.set(md, arr[Math.floor(lowQ * (arr.length - 1))]);
    pHigh.set(md, arr[Math.floor(highQ * (arr.length - 1))]);
  }
  return { pLow, pHigh, maxMd };
}

function getSelectedTeamOutlookByMatchday(currentTable, allFixtures, selectedTeam, startMd, scenario = null, applyScenario = false, overrideMap = null, sims = 1200) {
  if (!selectedTeam) return { byMd: new Map(), maxMd: Math.max(34, startMd || 0) };
  const teams = currentTable.map((t) => t.team);
  const fxs = canonicalizeAllFixtures(allFixtures, teams).filter((f) => f.round > startMd);
  const byRound = groupFixturesByRound(fxs);
  const maxMd = Math.max(startMd, ...fxs.map((f) => f.round), 34);
  const byMdSamples = new Map();
  for (let md = startMd + 1; md <= maxMd; md += 1) byMdSamples.set(md, []);

  for (let s = 0; s < sims; s += 1) {
    const rows = new Map(currentTable.map((t) => [t.team, { ...t }]));
    for (let md = startMd + 1; md <= maxMd; md += 1) {
      const strengths = DYNAMIC_SIM_REFIT ? buildTeamStrengths([...rows.values()]) : buildTeamStrengths(currentTable, allFixtures);
      for (const f of (byRound.get(md) || [])) {
        const hs = strengths.get(f.home);
        const as = strengths.get(f.away);
        if (!hs || !as) continue;
        const isHome = f.home === selectedTeam;
        const isAway = f.away === selectedTeam;
        const forced = (applyScenario && (isHome || isAway) && scenario)
          ? forcedOutcomeByScenario(scenario, isHome)
          : null;
        const forcedSingle = getOverrideForFixture(f, overrideMap);
        let gHome;
        let gAway;
        if (forcedSingle || forced) {
          const use = forcedSingle || forced;
          gHome = use.xgHome;
          gAway = use.xgAway;
        } else {
          const { xgHome, xgAway } = adjustedXG(hs, as);
          gHome = poissonSample(xgHome);
          gAway = poissonSample(xgAway);
        }
        applyResult(rows, f.home, f.away, gHome, gAway);
      }
      const ranked = rankRows(rows);
      const pos = ranked.findIndex((r) => r.team === selectedTeam) + 1;
      if (pos > 0) byMdSamples.get(md).push(pos);
    }
  }

  const byMd = new Map();
  const relegationFrom = Math.max(16, teams.length - 2);
  const maxStd = Math.max((teams.length - 1) / 2, 1);
  for (const [md, arr] of byMdSamples.entries()) {
    if (!arr.length) continue;
    const n = arr.length;
    const avgPos = arr.reduce((s, v) => s + v, 0) / n;
    const variance = arr.reduce((s, v) => s + ((v - avgPos) ** 2), 0) / n;
    const stdPos = Math.sqrt(variance);
    const pTitle = arr.filter((p) => p === 1).length / n;
    const pTop2 = arr.filter((p) => p <= 2).length / n;
    const pTop3 = arr.filter((p) => p <= 3).length / n;
    const pBottom3 = arr.filter((p) => p >= relegationFrom).length / n;
    const certainty = Math.max(0, Math.min(1, 1 - (stdPos / maxStd)));
    byMd.set(md, { avgPos, stdPos, pTitle, pTop2, pTop3, pBottom3, certainty, n });
  }
  return { byMd, maxMd };
}

function renderPage(summaryDoc, state, currentTable, remainingFixtures, allFixtures, selectedTeam, scenario, matchdayFilter = 'all', piLevel = 95, overrideEntries = [], backtestReport = null, snapshotFilter = 'current') {
  const h = escapeHtml;
  const rows = Array.isArray(summaryDoc?.summary) ? summaryDoc.summary : [];
  const generatedAt = summaryDoc?.generatedAt || null;
  const currentRanked = rankCurrentTable(currentTable || []);
  const currentPosByTeam = new Map(currentRanked.map((t, i) => [t.team, i + 1]));
  const currentPtsByTeam = new Map((currentTable || []).map((t) => [t.team, Number(t.points || 0)]));
  const { level: pi, lowQ, highQ } = piBounds(piLevel);
  const overrideMap = parseOverrideEntries(overrideEntries);
  const strengthsNow = buildTeamStrengths(currentTable || [], allFixtures || []);
  const shouldUseLiveSummary = Boolean(
    selectedTeam ||
    scenario !== 'none' ||
    overrideMap.size > 0 ||
    snapshotFilter !== 'current'
  );
  const overrideEntriesSorted = toOverrideEntries(overrideMap).sort();
  const simKey = JSON.stringify({
    generatedAt,
    selectedTeam: selectedTeam || '',
    scenario: scenario || '',
    snapshotFilter: snapshotFilter || 'current',
    pi,
    overrides: overrideEntriesSorted,
    table: (currentTable || []).map((t) => [t.team, Number(t.played || 0), Number(t.points || 0), Number(t.gf || 0), Number(t.ga || 0)]),
    remainingCount: Array.isArray(remainingFixtures) ? remainingFixtures.length : 0,
  });
  const liveComputed = getCachedLiveCompute(simKey, () => withSeededRandom(simKey, () => {
    const liveSummary = shouldUseLiveSummary
      ? simulateSummaryFromSnapshot(currentTable || [], remainingFixtures || [], selectedTeam, scenario, overrideMap, SNAPSHOT_SIMS, lowQ, highQ)
      : null;
    const upcomingMatchesAll = getNextMatchPredictions(currentTable || [], remainingFixtures || [], allFixtures || [], selectedTeam, scenario, true, overrideMap);
    const scenarioResult = scenarioSimulation(currentTable || [], remainingFixtures || [], allFixtures || [], selectedTeam, scenario, overrideMap, SCENARIO_SIMS, lowQ, highQ);
    const actualHist = getActualPositionHistory(currentTable || [], allFixtures || []);
    const snapshotMd = snapshotFilter === 'current' ? (actualHist.currentMd || 0) : Number(snapshotFilter);
    const projectionStartMd = Number.isInteger(snapshotMd) && snapshotMd >= 0 ? snapshotMd : (actualHist.currentMd || 0);
    const projectedHist = getProjectedPositionHistory(currentTable || [], allFixtures || [], projectionStartMd, selectedTeam, scenario, true, overrideMap);
    const piHist = getSelectedTeamPIByMatchday(currentTable || [], allFixtures || [], selectedTeam, projectionStartMd, scenario, true, overrideMap, 1500, lowQ, highQ);
    const outlookHist = getSelectedTeamOutlookByMatchday(currentTable || [], allFixtures || [], selectedTeam, projectionStartMd, scenario, true, overrideMap, 1200);
    return {
      liveSummary,
      upcomingMatchesAll,
      scenarioResult,
      actualHist,
      projectionStartMd,
      projectedHist,
      piHist,
      outlookHist,
    };
  }));
  const rowsSource = liveComputed.liveSummary || rows;
  const snapshotMdLimit = snapshotFilter === 'current' ? null : Number(snapshotFilter);
  const upcomingMatchesAll = liveComputed.upcomingMatchesAll;
  const playedTeamMatches = selectedTeam
    ? getNextMatchPredictions(currentTable || [], allFixtures || [], allFixtures || [], selectedTeam, scenario, false, null)
      .filter((m) => {
        if (!m.finished) return false;
        if (!(m.home === selectedTeam || m.away === selectedTeam)) return false;
        const md = parseMatchdayLabel(m.round);
        return snapshotMdLimit === null ? true : md <= snapshotMdLimit;
      })
    : [];
  const nextMatchesAll = selectedTeam
    ? [...playedTeamMatches, ...upcomingMatchesAll]
    : upcomingMatchesAll;
  const availableMatchdays = Array.from(new Set(
    nextMatchesAll.map((m) => parseMatchdayLabel(m.round)).filter((x) => Number.isFinite(x))
  )).sort((a, b) => a - b);
  const nextMatches = nextMatchesAll.filter((m) => {
    const byTeam = selectedTeam ? (m.home === selectedTeam || m.away === selectedTeam) : true;
    const md = parseMatchdayLabel(m.round);
    const byMd = matchdayFilter === 'all' ? true : md === Number(matchdayFilter);
    return byTeam && byMd;
  }).slice(0, 60);

  const actualHist = liveComputed.actualHist;
  const projectionStartMd = liveComputed.projectionStartMd;
  const projectedHist = liveComputed.projectedHist;
  const piHist = liveComputed.piHist;
  const outlookHist = liveComputed.outlookHist;
  const maxMd = Math.max(34, projectionStartMd, projectedHist.maxMd || 34, piHist.maxMd || 34, outlookHist.maxMd || 34);
  const finalProjectedMap = projectedHist.byMd.get(maxMd) || new Map();

  const rowsByExpectedPos = [...rowsSource]
    .map((r) => {
      const expectedPos = Array.isArray(r.positions)
        ? r.positions.reduce((sum, p) => sum + (p.position * p.prob), 0)
        : null;
      const projectedRank = finalProjectedMap.get(r.team) || null;
      return { ...r, expectedPos, projectedRank };
    })
    .sort((a, b) => {
      const ar = a.projectedRank || 99;
      const br = b.projectedRank || 99;
      if (ar !== br) return ar - br;
      return (a.expectedPos || 99) - (b.expectedPos || 99);
    });
  const expectedPosByTeam = new Map(rowsByExpectedPos.map((r, i) => [r.team, i + 1]));

  const iconByTeam = new Map();
  for (const f of (remainingFixtures || [])) {
    const home = canonicalTeamName(f.homeTeam, currentTable.map((t) => t.team));
    const away = canonicalTeamName(f.awayTeam, currentTable.map((t) => t.team));
    const homeIcon = normalizeIconUrl(f.homeIcon);
    const awayIcon = normalizeIconUrl(f.awayIcon);
    if (home && homeIcon && !iconByTeam.has(home)) iconByTeam.set(home, homeIcon);
    if (away && awayIcon && !iconByTeam.has(away)) iconByTeam.set(away, awayIcon);
  }
  const iconUrlForTeam = (team) => {
    const key = teamKey(team);
    if (FORCE_FALLBACK_ICON_TEAMS.has(key)) {
      return TEAM_ICON_FALLBACKS[key] || null;
    }
    const dynamic = iconByTeam.get(team);
    if (dynamic) return dynamic;
    return TEAM_ICON_FALLBACKS[key] || null;
  };
  const chartIconByTeam = Object.fromEntries(
    (currentTable || []).map((t) => [t.team, iconUrlForTeam(t.team)])
  );
  const chartColorByTeam = Object.fromEntries(
    (currentTable || []).map((t) => [t.team, TEAM_COLOR_OVERRIDES[teamKey(t.team)] || null])
  );

  const backtestBest = backtestReport?.best || null;
  const backtestSeasons = Number(backtestReport?.seasons?.length || 0);
  const backtestGenerated = backtestReport?.generatedAt || null;
  const backtestHitRate = Number(backtestBest?.hitRate || 0);
  const backtestBalancedHitRate = Number(backtestBest?.balancedHitRate || 0);
  const backtestEce = Number(backtestBest?.ece || 0);
  const backtestSpearman = Number(backtestBest?.spearman || 0);
  const backtestPairwise = Number(backtestBest?.pairwiseAcc || 0);
  const backtestTop3Hit = Number(backtestBest?.top3Hit || 0);
  const backtestLogLoss = Number(backtestBest?.logLoss || 0);
  const backtestBrier = Number(backtestBest?.brier || 0);
  const backtestRankMae = Number(backtestBest?.rankMae || 0);
  const baseParams = { matchday: matchdayFilter, scenario, pi, snapshot: snapshotFilter };
  const selectedTeamLabel = selectedTeam ? h(selectedTeam) : 'Alle Teams';
  const clearTeamHref = buildPageHref({ ...baseParams, team: '' }, overrideMap);
  function teamHref(team) {
    return buildOverrideHref({ ...baseParams, team }, overrideMap, '0||', 'none');
  }

  const tableRows = rowsByExpectedPos
    .map((r, idx) => `
      <tr class="border-b border-slate-100 ${r.team === selectedTeam ? 'bg-blue-50' : ''}">
        <td class="px-2 py-2 whitespace-nowrap">${idx + 1}.</td>
        <td class="hidden px-2 py-2 md:table-cell">
          ${iconUrlForTeam(r.team)
            ? `<img src="${h(iconUrlForTeam(r.team))}" alt="${h(r.team)}" class="h-6 w-6 rounded-full object-contain bg-white ring-1 ring-slate-200" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold text-slate-700',textContent:'--'}))">`
            : '<span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold text-slate-700">--</span>'}
        </td>
        <td class="px-2 py-2 font-medium whitespace-nowrap"><a class="hover:underline" href="${h(teamHref(r.team))}">${h(r.team)}</a></td>
        <td class="px-2 py-2 whitespace-nowrap">${currentPosByTeam.get(r.team) || '-'} (${currentPtsByTeam.get(r.team) ?? '-'})</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.projectedRank || (idx + 1)}. <span class="text-slate-500">[${positionQuantile(r.positions, lowQ) || '-'}-${positionQuantile(r.positions, highQ) || '-'}]</span></td>
        <td class="hidden px-2 py-2 whitespace-nowrap md:table-cell">${r.avgPoints.toFixed(1)} <span class="text-slate-500">[${(r.pLow ?? r.p05).toFixed(1)}-${(r.pHigh ?? r.p95).toFixed(1)}]</span></td>
        <td class="hidden px-2 py-2 whitespace-nowrap lg:table-cell">${fmtPct(r.p1)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${fmtPct(r.pTop2)}</td>
        <td class="hidden px-2 py-2 whitespace-nowrap md:table-cell">${fmtPct(r.pTop3)}</td>
        <td class="hidden px-2 py-2 whitespace-nowrap lg:table-cell">${fmtPct(r.p16)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${fmtPct(r.p17_18)}</td>
      </tr>
    `)
    .join('');

  const top2Live = [...rowsSource].sort((a, b) => b.pTop2 - a.pTop2);
  const top3Live = [...rowsSource].sort((a, b) => b.pTop3 - a.pTop3);
  const relegLive = [...rowsSource].sort((a, b) => b.pBottom3 - a.pBottom3);

  const top2Rows = top2Live
    .slice(0, 8)
    .map((r) => `
      <tr class="border-b border-slate-100">
        <td class="px-2 py-2 ${r.team === selectedTeam ? 'font-bold' : 'font-medium'}">${h(r.team)}</td>
        <td class="px-2 py-2">${pctBar(r.pTop2)}</td>
        <td class="px-2 py-2">${fmtPct(r.pTop2)}</td>
      </tr>
    `)
    .join('');

  const relegRows = relegLive
    .slice(0, 8)
    .map((r) => `
      <tr class="border-b border-slate-100">
        <td class="px-2 py-2 ${r.team === selectedTeam ? 'font-bold' : 'font-medium'}">${h(r.team)}</td>
        <td class="px-2 py-2">${pctBar(r.pBottom3)}</td>
        <td class="px-2 py-2">${fmtPct(r.pBottom3)}</td>
      </tr>
    `)
    .join('');

  const top3Rows = top3Live
    .slice(0, 8)
    .map((r) => `
      <tr class="border-b border-slate-100">
        <td class="px-2 py-2 ${r.team === selectedTeam ? 'font-bold' : 'font-medium'}">${h(r.team)}</td>
        <td class="px-2 py-2">${pctBar(r.pTop3)}</td>
        <td class="px-2 py-2">${fmtPct(r.pTop3)}</td>
      </tr>
    `)
    .join('');

  const modelTip = (m) => {
    const vals = [
      ['H', m.pHome],
      ['D', m.pDraw],
      ['A', m.pAway]
    ].sort((a, b) => b[1] - a[1]);
    if (vals[0][1] === vals[1][1]) return null;
    return vals[0][0];
  };
  const playedWithResult = nextMatches.filter((m) => m.finished && m.actualOutcome);
  const decidedTips = playedWithResult
    .map((m) => ({ tip: modelTip(m), actual: m.actualOutcome }))
    .filter((x) => x.tip);
  const hitCount = decidedTips.filter((x) => x.tip === x.actual).length;
  const hitTotal = decidedTips.length;
  const hitRate = hitTotal > 0 ? (100 * hitCount / hitTotal) : null;
  const leaguePlayedMatches = getNextMatchPredictions(currentTable || [], allFixtures || [], allFixtures || [], null, null, false, null)
    .filter((m) => {
      if (!(m.finished && m.actualOutcome)) return false;
      const md = parseMatchdayLabel(m.round);
      return snapshotMdLimit === null ? true : md <= snapshotMdLimit;
    });
  const leaguePlayedFiltered = leaguePlayedMatches.filter((m) => {
    const md = parseMatchdayLabel(m.round);
    return matchdayFilter === 'all' ? true : md === Number(matchdayFilter);
  });
  const teamHitMap = new Map();
  const EPS = 1e-12;
  for (const m of leaguePlayedFiltered) {
    const tip = modelTip(m);
    const correct = tip ? (tip === m.actualOutcome) : false;
    const homePts = m.homeGoals > m.awayGoals ? 3 : (m.homeGoals === m.awayGoals ? 1 : 0);
    const awayPts = m.awayGoals > m.homeGoals ? 3 : (m.homeGoals === m.awayGoals ? 1 : 0);
    const homeXPts = (3 * m.pHome) + m.pDraw;
    const awayXPts = (3 * m.pAway) + m.pDraw;
    const yHome = m.actualOutcome === 'H' ? 1 : 0;
    const yDraw = m.actualOutcome === 'D' ? 1 : 0;
    const yAway = m.actualOutcome === 'A' ? 1 : 0;
    const pActual = m.actualOutcome === 'H' ? m.pHome : (m.actualOutcome === 'D' ? m.pDraw : m.pAway);
    const logLoss = -Math.log(Math.max(EPS, Math.min(1, Number(pActual || 0))));
    const brier = (
      ((m.pHome - yHome) ** 2) +
      ((m.pDraw - yDraw) ** 2) +
      ((m.pAway - yAway) ** 2)
    ) / 3;
    const updates = [
      { team: m.home, actualPts: homePts, expPts: homeXPts, logLoss, brier },
      { team: m.away, actualPts: awayPts, expPts: awayXPts, logLoss, brier }
    ];
    for (const u of updates) {
      if (!teamHitMap.has(u.team)) teamHitMap.set(u.team, { team: u.team, hits: 0, tipTotal: 0, matches: 0, actualPts: 0, expPts: 0, llSum: 0, brierSum: 0, scoreN: 0 });
      const row = teamHitMap.get(u.team);
      row.matches += 1;
      row.actualPts += u.actualPts;
      row.expPts += u.expPts;
      row.llSum += u.logLoss;
      row.brierSum += u.brier;
      row.scoreN += 1;
      if (tip) {
        row.tipTotal += 1;
        if (correct) row.hits += 1;
      }
    }
  }
  const baseTeamRows = [...teamHitMap.values()]
    .map((r) => ({
      ...r,
      rate: r.tipTotal > 0 ? (100 * r.hits / r.tipTotal) : null,
      pointDiff: r.actualPts - r.expPts,
      avgLogLoss: r.scoreN > 0 ? (r.llSum / r.scoreN) : null,
      avgBrier: r.scoreN > 0 ? (r.brierSum / r.scoreN) : null
    }));
  const actualRank = new Map(baseTeamRows
    .slice()
    .sort((a, b) => {
      if (b.actualPts !== a.actualPts) return b.actualPts - a.actualPts;
      return a.team.localeCompare(b.team);
    })
    .map((r, i) => [r.team, i + 1]));
  const expRank = new Map(baseTeamRows
    .slice()
    .sort((a, b) => {
      if (b.expPts !== a.expPts) return b.expPts - a.expPts;
      return a.team.localeCompare(b.team);
    })
    .map((r, i) => [r.team, i + 1]));
  const teamHitRows = baseTeamRows
    .map((r) => ({
      ...r,
      actualRank: actualRank.get(r.team) || null,
      expRank: expRank.get(r.team) || null,
      placeDiff: (expRank.get(r.team) || 0) - (actualRank.get(r.team) || 0)
    }))
    .sort((a, b) => {
      if ((b.rate ?? -1) !== (a.rate ?? -1)) return (b.rate ?? -1) - (a.rate ?? -1);
      if (b.hits !== a.hits) return b.hits - a.hits;
      return a.team.localeCompare(b.team);
    });
  const teamMeanRate = teamHitRows.length > 0
    ? (teamHitRows.reduce((s, r) => s + (r.rate ?? 0), 0) / teamHitRows.length)
    : null;
  const median = (arr) => {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const teamHitsTotal = teamHitRows.reduce((s, r) => s + r.hits, 0);
  const teamTipsTotal = teamHitRows.reduce((s, r) => s + r.tipTotal, 0);
  const teamOverallRate = teamTipsTotal > 0 ? (100 * teamHitsTotal / teamTipsTotal) : null;
  const teamMeanActualPts = teamHitRows.length > 0
    ? (teamHitRows.reduce((s, r) => s + r.actualPts, 0) / teamHitRows.length)
    : null;
  const teamMeanExpPts = teamHitRows.length > 0
    ? (teamHitRows.reduce((s, r) => s + r.expPts, 0) / teamHitRows.length)
    : null;
  const teamMedianPointDiff = median(teamHitRows.map((r) => r.pointDiff));
  const teamMedianPlaceDiff = median(teamHitRows.map((r) => r.placeDiff));
  const teamScoreNTotal = teamHitRows.reduce((s, r) => s + r.scoreN, 0);
  const teamLogLossSum = teamHitRows.reduce((s, r) => s + r.llSum, 0);
  const teamBrierSum = teamHitRows.reduce((s, r) => s + r.brierSum, 0);
  const teamWeightedLogLoss = teamScoreNTotal > 0 ? (teamLogLossSum / teamScoreNTotal) : null;
  const teamWeightedBrier = teamScoreNTotal > 0 ? (teamBrierSum / teamScoreNTotal) : null;
  const teamHitRowsHtml = teamHitRows
    .map((r, i) => `
      <tr class="border-b border-slate-100 ${r.team === selectedTeam ? 'bg-blue-50' : ''}">
        <td class="px-2 py-2 whitespace-nowrap">${i + 1}.</td>
        <td class="px-2 py-2 whitespace-nowrap ${r.team === selectedTeam ? 'font-semibold' : ''}">${h(r.team)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.hits}/${r.tipTotal}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.rate === null ? '-' : `${r.rate.toFixed(1)}%`}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.avgLogLoss === null ? '-' : r.avgLogLoss.toFixed(3)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.avgBrier === null ? '-' : r.avgBrier.toFixed(3)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.actualPts.toFixed(1)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.expPts.toFixed(1)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${r.pointDiff > 0 ? 'text-emerald-700' : (r.pointDiff < 0 ? 'text-rose-700' : 'text-slate-700')}">${r.pointDiff > 0 ? '+' : ''}${r.pointDiff.toFixed(1)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${r.placeDiff > 0 ? 'text-emerald-700' : (r.placeDiff < 0 ? 'text-rose-700' : 'text-slate-700')}">${r.placeDiff > 0 ? '+' : ''}${r.placeDiff}</td>
      </tr>
    `)
    .join('');
  const teamSummaryRowHtml = teamHitRows.length > 0
    ? `
      <tr class="border-t-2 border-slate-300 bg-slate-50 font-semibold">
        <td class="px-2 py-2 whitespace-nowrap" colspan="2">Aggregat</td>
        <td class="px-2 py-2 whitespace-nowrap">${teamHitsTotal}/${teamTipsTotal}</td>
        <td class="px-2 py-2 whitespace-nowrap">${teamOverallRate === null ? '-' : `${teamOverallRate.toFixed(1)}%`}</td>
        <td class="px-2 py-2 whitespace-nowrap">${teamWeightedLogLoss === null ? '-' : teamWeightedLogLoss.toFixed(3)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${teamWeightedBrier === null ? '-' : teamWeightedBrier.toFixed(3)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${teamMeanActualPts === null ? '-' : teamMeanActualPts.toFixed(1)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${teamMeanExpPts === null ? '-' : teamMeanExpPts.toFixed(1)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${Number(teamMedianPointDiff) > 0 ? 'text-emerald-700' : (Number(teamMedianPointDiff) < 0 ? 'text-rose-700' : 'text-slate-700')}">${teamMedianPointDiff === null ? '-' : `${teamMedianPointDiff > 0 ? '+' : ''}${teamMedianPointDiff.toFixed(1)}`}</td>
        <td class="px-2 py-2 whitespace-nowrap ${Number(teamMedianPlaceDiff) > 0 ? 'text-emerald-700' : (Number(teamMedianPlaceDiff) < 0 ? 'text-rose-700' : 'text-slate-700')}">${teamMedianPlaceDiff === null ? '-' : `${teamMedianPlaceDiff > 0 ? '+' : ''}${teamMedianPlaceDiff.toFixed(1)}`}</td>
      </tr>
    `
    : '';

  const matchRows = nextMatches
    .map((m) => {
      const maxP = Math.max(m.pHome, m.pDraw, m.pAway);
      const rowKey = fixtureKey(parseMatchdayLabel(m.round), m.home, m.away);
      const rowOverride = overrideMap.get(rowKey) || null;
      const overrideLabel = rowOverride === 'H'
        ? 'Heimsieg'
        : rowOverride === 'D'
          ? 'Remis'
          : rowOverride === 'A'
            ? 'Auswärtssieg'
            : '';
      const selectedIsHome = m.home === selectedTeam;
      const selectedIsAway = m.away === selectedTeam;
      let selectedOutcomeClass = '';
      if (selectedIsHome || selectedIsAway) {
        const selectedWin = selectedIsHome ? m.pHome : m.pAway;
        const selectedLoss = selectedIsHome ? m.pAway : m.pHome;
        const selectedDraw = m.pDraw;
        const selectedBest = Math.max(selectedWin, selectedDraw, selectedLoss);
        if (selectedBest === selectedWin) selectedOutcomeClass = 'font-bold text-emerald-700';
        else if (selectedBest === selectedLoss) selectedOutcomeClass = 'font-bold text-rose-700';
        else selectedOutcomeClass = 'font-bold text-amber-700';
      }
      const baseParams = { team: selectedTeam || '', matchday: matchdayFilter, scenario, pi, snapshot: snapshotFilter };
      const hrefH = buildOverrideHref(baseParams, overrideMap, rowKey, 'H');
      const hrefD = buildOverrideHref(baseParams, overrideMap, rowKey, 'D');
      const hrefA = buildOverrideHref(baseParams, overrideMap, rowKey, 'A');
      const hrefR = buildOverrideHref(baseParams, overrideMap, rowKey, 'none');
      const predictedOutcome = modelTip(m);
      const predictionLabel = predictedOutcome === 'H'
        ? 'H'
        : predictedOutcome === 'D'
          ? 'D'
          : predictedOutcome === 'A'
            ? 'A'
            : '-';
      const predictionCorrect = m.finished && m.actualOutcome && predictedOutcome
        ? (m.actualOutcome === predictedOutcome)
        : null;
      const resultLabel = m.finished && m.homeGoals !== null && m.awayGoals !== null
        ? `${m.homeGoals}:${m.awayGoals}`
        : '-';
      const oddsPct = (p) => `${Math.round(Number(p || 0) * 100)}%`;
      const actualOutcomeClass = !m.finished || !m.actualOutcome
        ? 'text-slate-700'
        : m.actualOutcome === 'H'
          ? 'text-emerald-700'
          : m.actualOutcome === 'D'
            ? 'text-amber-700'
            : 'text-rose-700';
      const playedBadgeClass = !m.finished || !m.actualOutcome
        ? 'bg-slate-200 text-slate-700'
        : m.actualOutcome === 'H'
          ? 'bg-emerald-100 text-emerald-800'
          : m.actualOutcome === 'D'
            ? 'bg-amber-100 text-amber-800'
            : 'bg-rose-100 text-rose-800';
      const homeTeamOutcomeClass = !m.finished || !m.actualOutcome
        ? ''
        : m.actualOutcome === 'H'
          ? 'text-emerald-700'
          : m.actualOutcome === 'D'
            ? 'text-amber-700'
            : 'text-rose-700';
      const awayTeamOutcomeClass = !m.finished || !m.actualOutcome
        ? ''
        : m.actualOutcome === 'A'
          ? 'text-emerald-700'
          : m.actualOutcome === 'D'
            ? 'text-amber-700'
            : 'text-rose-700';
      const homeSelectedBoldClass = m.home === selectedTeam ? 'font-bold' : '';
      const awaySelectedBoldClass = m.away === selectedTeam ? 'font-bold' : '';
      const homeTeamClass = m.finished
        ? `${homeTeamOutcomeClass} ${homeSelectedBoldClass}`.trim()
        : (m.home === selectedTeam ? selectedOutcomeClass : '');
      const awayTeamClass = m.finished
        ? `${awayTeamOutcomeClass} ${awaySelectedBoldClass}`.trim()
        : (m.away === selectedTeam ? selectedOutcomeClass : '');

      return `
      <tr class="border-b border-slate-100 ${selectedOutcomeClass ? 'bg-slate-50' : ''}">
        <td class="px-2 py-2 whitespace-nowrap">${h(m.round)}</td>
        <td class="hidden px-2 py-2 whitespace-nowrap md:table-cell">${h(fmtDateTimeDE(m.date))}</td>
        <td class="px-2 py-2 whitespace-nowrap ${m.finished ? `font-semibold ${actualOutcomeClass}` : 'text-slate-500'}">${h(resultLabel)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${homeTeamClass}">${h(m.home)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${awayTeamClass}">${h(m.away)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${m.pHome === maxP ? 'font-bold text-blue-700' : ''}">${oddsPct(m.pHome)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${m.pDraw === maxP ? 'font-bold text-blue-700' : ''}">${oddsPct(m.pDraw)}</td>
        <td class="px-2 py-2 whitespace-nowrap ${m.pAway === maxP ? 'font-bold text-blue-700' : ''}">${oddsPct(m.pAway)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${predictionLabel}</td>
        <td class="px-2 py-2 whitespace-nowrap">
          ${predictionCorrect === null
            ? '<span class="text-slate-500">-</span>'
            : predictionCorrect
              ? '<span class="font-semibold text-emerald-700">Ja</span>'
              : '<span class="font-semibold text-rose-700">Nein</span>'}
        </td>
        <td class="hidden px-2 py-2 whitespace-nowrap md:table-cell">${m.xgHome.toFixed(1)} : ${m.xgAway.toFixed(1)}</td>
        <td class="px-2 py-2">
          ${m.finished
            ? `<span class="rounded px-2 py-1 text-xs font-semibold ${playedBadgeClass}">gespielt</span>`
            : `
              <div class="flex items-center gap-1">
                <a href="${h(hrefH)}" class="rounded px-2 py-1 text-xs font-semibold ${rowOverride === 'H' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'}">H</a>
                <a href="${h(hrefD)}" class="rounded px-2 py-1 text-xs font-semibold ${rowOverride === 'D' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-700'}">D</a>
                <a href="${h(hrefA)}" class="rounded px-2 py-1 text-xs font-semibold ${rowOverride === 'A' ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'}">A</a>
                ${rowOverride ? `<a href="${h(hrefR)}" class="rounded px-2 py-1 text-xs font-semibold bg-slate-200 text-slate-700">x</a>` : ''}
              </div>
              ${rowOverride ? `<div class="mt-1 text-xs text-slate-500">${h(overrideLabel)}</div>` : ''}
            `}
        </td>
      </tr>
    `;
    })
    .join('');

  const scenarioResult = liveComputed.scenarioResult;
  const scenarioOptions = [
    { value: 'none', label: 'Kein Override (Basis)' },
    { value: 'win_all', label: scenarioLabel('win_all') },
    { value: 'win_home_draw_away', label: scenarioLabel('win_home_draw_away') },
    { value: 'draw_all', label: scenarioLabel('draw_all') },
    { value: 'lose_all', label: scenarioLabel('lose_all') },
  ];
  const matchdayOptions = [
    `<option value="all" ${matchdayFilter === 'all' ? 'selected' : ''}>Alle Spieltage</option>`,
    ...availableMatchdays.map((md) => `<option value="${md}" ${String(md) === String(matchdayFilter) ? 'selected' : ''}>${md}. Spieltag</option>`),
  ].join('');
  const snapshotOptions = [
    `<option value="current" ${snapshotFilter === 'current' ? 'selected' : ''}>Aktueller Stand (${projectionStartMd}. Spieltag)</option>`,
    ...Array.from({ length: Math.max(0, actualHist.currentMd || 0) }, (_, i) => i + 1)
      .reverse()
      .map((md) => `<option value="${md}" ${String(md) === String(snapshotFilter) ? 'selected' : ''}>Sprung zu ${md}. Spieltag</option>`),
  ].join('');
  const piOptions = PI_LEVELS
    .map((v) => `<option value="${v}" ${v === pi ? 'selected' : ''}>${v}%</option>`)
    .join('');
  const scenarioOptionHtml = scenarioOptions
    .map((s) => `<option value="${s.value}" ${s.value === scenario ? 'selected' : ''}>${s.label}</option>`)
    .join('');
  const currentOverrideEntries = toOverrideEntries(overrideMap);
  const overrideHiddenInputs = currentOverrideEntries
    .map((ov) => `<input type="hidden" name="ov" value="${h(ov)}">`)
    .join('');
  const likelyLine = scenarioResult
    ? scenarioResult.likelyTop.map((x) => `${x.pos}. (${fmtPct(x.p)})`).join(', ')
    : '-';
  const strengthRowsData = (currentTable || [])
    .map((t) => {
      const s = strengthsNow.get(t.team);
      if (!s) return null;
      const played = Number(t.played || 0);
      const shrink = played / (played + 8);
      const netStrength = (s.att / (s.def || 1));
      return {
        team: t.team,
        icon: iconUrlForTeam(t.team),
        played,
        shrink,
        att: s.att,
        def: s.def,
        attHome: s.attHome,
        defHome: s.defHome,
        attAway: s.attAway,
        defAway: s.defAway,
        power: s.power,
        netStrength,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (b.power !== a.power) return b.power - a.power;
      return b.netStrength - a.netStrength;
    });
  const selectedStrength = selectedTeam ? (strengthRowsData.find((r) => r.team === selectedTeam) || null) : null;
  const strengthRows = strengthRowsData
    .map((r, i) => `
      <tr class="border-b border-slate-100 ${r.team === selectedTeam ? 'bg-blue-50' : ''}">
        <td class="px-2 py-2 whitespace-nowrap">${i + 1}.</td>
        <td class="px-2 py-2 whitespace-nowrap">
          ${r.icon
            ? `<img src="${h(r.icon)}" alt="${h(r.team)}" class="h-6 w-6 rounded-full object-contain bg-white ring-1 ring-slate-200" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold text-slate-700',textContent:'--'}))">`
            : '<span class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold text-slate-700">--</span>'}
        </td>
        <td class="px-2 py-2 whitespace-nowrap ${r.team === selectedTeam ? 'font-semibold' : ''}">${h(r.team)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.power.toFixed(2)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.att.toFixed(2)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.def.toFixed(2)}</td>
        <td class="px-2 py-2 whitespace-nowrap">${r.netStrength.toFixed(2)}</td>
      </tr>
    `)
    .join('');
  const selectedTeamOutlookRows = selectedTeam
    ? Array.from({ length: Math.max(0, maxMd - projectionStartMd) }, (_, i) => projectionStartMd + i + 1)
      .map((md) => {
        const m = outlookHist.byMd.get(md);
        if (!m) return '';
        const low = piHist.pLow.get(md);
        const high = piHist.pHigh.get(md);
        const certaintyLabel = m.certainty >= 0.7 ? 'hoch' : (m.certainty >= 0.45 ? 'mittel' : 'niedrig');
        return `
          <tr class="border-b border-slate-100">
            <td class="px-2 py-2 whitespace-nowrap">${md}. Spieltag</td>
            <td class="px-2 py-2 whitespace-nowrap">${m.avgPos.toFixed(2)} <span class="text-slate-500">(+/-${m.stdPos.toFixed(2)})</span></td>
            <td class="px-2 py-2 whitespace-nowrap">${(Number.isFinite(low) && Number.isFinite(high)) ? `${low}-${high}` : '-'}</td>
            <td class="px-2 py-2 whitespace-nowrap">${fmtPct(m.pTop3)}</td>
            <td class="px-2 py-2 whitespace-nowrap">${fmtPct(m.pBottom3)}</td>
            <td class="px-2 py-2 whitespace-nowrap">${fmtPct(m.pTitle)}</td>
            <td class="px-2 py-2 whitespace-nowrap">${(m.certainty * 100).toFixed(0)}% <span class="text-slate-500">(${certaintyLabel})</span></td>
          </tr>
        `;
      })
      .join('')
    : '';
  const mdLabels = Array.from({ length: maxMd }, (_, i) => i + 1);
  const teamNames = [...(currentTable || [])].map((t) => t.team).sort((a, b) => a.localeCompare(b));

  const chartSeries = teamNames.map((team) => {
    const actual = mdLabels.map((md) => {
      if (md > projectionStartMd) return null;
      const map = actualHist.byMd.get(md);
      return map ? (map.get(team) ?? null) : null;
    });
    const projected = mdLabels.map((md) => {
      if (md < projectionStartMd) return null;
      if (md === projectionStartMd) {
        const map = actualHist.byMd.get(md);
        return map ? (map.get(team) ?? null) : null;
      }
      const map = projectedHist.byMd.get(md);
      return map ? (map.get(team) ?? null) : null;
    });
    return { team, actual, projected };
  });

  const piUpper = mdLabels.map((md) => {
    if (md < projectionStartMd) return null;
    if (md === projectionStartMd) {
      const map = actualHist.byMd.get(md);
      return map ? (map.get(selectedTeam) ?? null) : null;
    }
    return piHist.pLow.get(md) ?? null;
  });
  const piLower = mdLabels.map((md) => {
    if (md < projectionStartMd) return null;
    if (md === projectionStartMd) {
      const map = actualHist.byMd.get(md);
      return map ? (map.get(selectedTeam) ?? null) : null;
    }
    return piHist.pHigh.get(md) ?? null;
  });

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>2. Bundesliga Prognose</title>
  <script src="https://cdn.tailwindcss.com/3.4.17"></script>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
  <script defer src="https://ua.e7ad.cc/script.js" data-website-id="b1361602-52df-47dc-b98c-8ee36da4505c"></script>
</head>
<body class="bg-slate-100 text-slate-900">
  <div class="mx-auto max-w-6xl px-4 py-6">
    <div class="grid gap-4">
      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h1 class="text-2xl font-bold tracking-tight"><a href="/" class="hover:underline">2. Bundesliga Prognose</a></h1>
            <p class="mt-2 text-sm text-slate-600">Stand: <span class="font-mono">${fmtDateTimeDE(generatedAt)}</span> (${TIME_ZONE})</p>
            <p class="mt-1 text-sm text-slate-600">Automatische Aktualisierung: Sonntag ${String(REFRESH_HOUR).padStart(2, '0')}:00 (${TIME_ZONE}) plus Nachholen beim Neustart.</p>
            <p class="mt-1 text-sm text-slate-600">Letzter Refresh: <span class="font-mono">${h(state?.lastStatus || 'n/a')}</span> | abgeschlossen: <span class="font-mono">${h(fmtDateTimeDE(state?.lastFinishedAt || null))}</span></p>
            <p class="mt-1 text-sm text-slate-600">Simulations-Basis: <span class="font-semibold">${snapshotFilter === 'current' ? `Aktuell (nach ${projectionStartMd}. Spieltag)` : `${projectionStartMd}. Spieltag`}</span></p>
          </div>
          <form method="get" action="/" class="w-full max-w-xs rounded-lg border border-slate-200 bg-slate-50 p-3 md:w-72">
            <p class="text-sm text-slate-600">Ausgewähltes Team: <span class="font-semibold">${selectedTeamLabel}</span></p>
            <label class="mt-2 mb-1 block text-sm text-slate-600">Sprung zu Spieltag</label>
            <select name="snapshot" class="w-full rounded-md border border-slate-300 px-3 py-2 text-sm">
              ${snapshotOptions}
            </select>
            <a href="${h(clearTeamHref)}" class="mt-2 inline-flex rounded-md bg-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-900 hover:bg-slate-300">Alle Teams</a>
            <input type="hidden" name="matchday" value="${h(matchdayFilter)}" />
            <input type="hidden" name="scenario" value="${h(scenario)}" />
            <input type="hidden" name="team" value="${h(selectedTeam || '')}" />
            <input type="hidden" name="pi" value="${pi}" />
            ${overrideHiddenInputs}
            <button type="submit" class="mt-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Stand anwenden</button>
          </form>
        </div>
      </section>

      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">Komplette Tabellenprognose</h2>
        <p class="mb-2 text-xs text-slate-500 md:hidden">Auf Mobilgeräten sind weniger Spalten sichtbar. Für alle Details nach rechts scrollen.</p>
        <div class="max-w-full overflow-x-auto [-webkit-overflow-scrolling:touch]">
        <table class="w-full text-sm md:min-w-[980px]">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">#</th>
                <th class="hidden px-2 py-2 text-left font-semibold md:table-cell whitespace-nowrap">Icon</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Team</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Aktuell (Platz/Punkte)</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Erwartet</th>
                <th class="hidden px-2 py-2 text-left font-semibold md:table-cell whitespace-nowrap">Ø Punkte</th>
                <th class="hidden px-2 py-2 text-left font-semibold lg:table-cell whitespace-nowrap">Platz 1</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Top 2</th>
                <th class="hidden px-2 py-2 text-left font-semibold md:table-cell whitespace-nowrap">Top 3</th>
                <th class="hidden px-2 py-2 text-left font-semibold lg:table-cell whitespace-nowrap">Relegation</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Abstieg</th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>
      </section>

      <div class="grid gap-4 md:grid-cols-3">
        <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 class="mb-3 text-lg font-semibold">Aufstiegsrennen Top 2</h2>
          <div class="overflow-x-auto">
          <table class="min-w-full text-sm">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold">Team</th>
                <th class="px-2 py-2 text-left font-semibold"></th>
                <th class="px-2 py-2 text-left font-semibold">Chance</th>
              </tr>
            </thead>
            <tbody>${top2Rows}</tbody>
          </table>
          </div>
        </section>
        <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 class="mb-3 text-lg font-semibold">Top 3 (inkl. Relegation)</h2>
          <div class="overflow-x-auto">
          <table class="min-w-full text-sm">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold">Team</th>
                <th class="px-2 py-2 text-left font-semibold"></th>
                <th class="px-2 py-2 text-left font-semibold">Chance</th>
              </tr>
            </thead>
            <tbody>${top3Rows}</tbody>
          </table>
          </div>
        </section>
        <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 class="mb-3 text-lg font-semibold">Abstiegsrisiko (Bottom 3)</h2>
          <div class="overflow-x-auto">
          <table class="min-w-full text-sm">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold">Team</th>
                <th class="px-2 py-2 text-left font-semibold"></th>
                <th class="px-2 py-2 text-left font-semibold">Chance</th>
              </tr>
            </thead>
            <tbody>${relegRows}</tbody>
          </table>
          </div>
        </section>
      </div>

      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">Ranking-Chart: Aktuell vs. Projektion</h2>
        <p class="mb-3 text-sm text-slate-600">x = Spieltag 1-34, y = Tabellenplatz (1 oben). Alle Teams: bis Spieltag ${projectionStartMd} durchgezogen, danach Projektion gestrichelt. Für <span class="font-semibold">${h(selectedTeam || '-')}</span> zeigt das Band den gewählten PI-Korridor (${pi}%). Das gewählte Szenario wirkt direkt auf Chart + Nächste Spiel-Prognosen.</p>
        <div class="h-[380px]">
          <canvas id="rankingChart"></canvas>
        </div>
      </section>

      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">Nächste Spiel-Prognosen</h2>
        <p class="mb-3 text-sm text-slate-600">Gefiltert nach Team <span class="font-semibold">${selectedTeamLabel}</span> und Spieltag <span class="font-semibold">${matchdayFilter === 'all' ? 'Alle' : `${matchdayFilter}. Spieltag`}</span>${selectedTeam ? '; inklusive bereits gespielter Partien.' : ''}</p>
        ${hitRate === null
          ? ''
          : `<p class="mb-3 text-sm text-slate-700">Modell-Ergebnisquote 1X2 (gespielte Spiele im aktuellen Filter): <span class="font-semibold">${hitCount}/${hitTotal}</span> (${hitRate.toFixed(1)}%).</p>`}
        <form method="get" action="/" class="mb-3 flex flex-wrap items-end gap-2">
          <div>
            <label class="mb-1 block text-sm text-slate-600">Spieltag-Filter</label>
            <select name="matchday" class="w-48 rounded-md border border-slate-300 px-3 py-2 text-sm">
              ${matchdayOptions}
            </select>
          </div>
          <input type="hidden" name="team" value="${h(selectedTeam || '')}" />
          <input type="hidden" name="pi" value="${pi}" />
          <input type="hidden" name="scenario" value="${h(scenario)}" />
          <input type="hidden" name="snapshot" value="${h(snapshotFilter)}" />
          ${overrideHiddenInputs}
          <button type="submit" class="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Spieltag anwenden</button>
        </form>
        <p class="mb-3 text-xs text-slate-500">Override direkt pro Spiel setzen: H = Heimsieg, D = Remis, A = Auswärtssieg, x = entfernen.</p>
        <div class="max-w-full overflow-x-auto [-webkit-overflow-scrolling:touch]">
          <table class="w-full text-sm md:min-w-[920px]">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Spieltag</th>
                <th class="hidden px-2 py-2 text-left font-semibold md:table-cell whitespace-nowrap">Anstoß</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Ergebnis</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Heim</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Auswärts</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Heimsieg</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Remis</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Auswärtssieg</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Modell</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Korrekt?</th>
                <th class="hidden px-2 py-2 text-left font-semibold md:table-cell whitespace-nowrap">xG (H:A)</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Override</th>
              </tr>
            </thead>
            <tbody>${matchRows}</tbody>
          </table>
        </div>
      </section>

      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">Modell-Ergebnisquote 1X2 pro Team</h2>
        <p class="mb-3 text-sm text-slate-600">Auswertung für <span class="font-semibold">${matchdayFilter === 'all' ? 'alle Spieltage' : `${matchdayFilter}. Spieltag`}</span> (nur bereits gespielte Partien).</p>
        ${teamMeanRate === null
          ? ''
          : `<p class="mb-3 text-sm text-slate-700">Mittelwert Ergebnisquote 1X2: <span class="font-semibold">${teamMeanRate.toFixed(1)}%</span> | Gesamt: <span class="font-semibold">${teamHitsTotal}/${teamTipsTotal}</span> (${(teamOverallRate || 0).toFixed(1)}%) | Gewichtet: LogLoss <span class="font-semibold">${teamWeightedLogLoss === null ? '-' : teamWeightedLogLoss.toFixed(3)}</span>, Brier <span class="font-semibold">${teamWeightedBrier === null ? '-' : teamWeightedBrier.toFixed(3)}</span>.</p>`}
        <p class="mb-3 text-xs text-slate-500">Niedriger ist besser bei LogLoss/Brier. Aggregat-Zeile: Ist-Pkt/xPts als Ø pro Team, Punktdiff/Platzdiff als Median.</p>
        <div class="max-w-full overflow-x-auto [-webkit-overflow-scrolling:touch]">
          <table class="w-full text-sm md:min-w-[1120px]">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">#</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Team</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Korrekt</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Ergebnisquote 1X2</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Avg LogLoss</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Brier 1X2</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Ist-Pkt</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">xPts</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Punktdiff</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Platzdiff</th>
              </tr>
            </thead>
            <tbody>${teamHitRowsHtml ? `${teamHitRowsHtml}${teamSummaryRowHtml}` : '<tr><td colspan="10" class="px-2 py-3 text-slate-600">Keine gespielten Partien im aktuellen Spieltag-Filter.</td></tr>'}</tbody>
          </table>
        </div>
      </section>

      ${selectedTeam ? `
      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">Modellstärke (Snapshot)</h2>
        <p class="mb-3 text-sm text-slate-600">Die Stärke wird pro gewähltem Stand (${projectionStartMd}. Spieltag) aus allen bis dahin gespielten Partien berechnet, nicht aus einer einzelnen Saisonphase. Werte um 1.00 entsprechen dem Liga-Mittel; bei <span class="font-mono">Def</span> gilt: kleiner ist besser.</p>
        ${selectedStrength ? `
        <div class="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          <p>
            ${(selectedStrength.icon
              ? `<img src="${h(selectedStrength.icon)}" alt="${h(selectedStrength.team)}" class="mr-1 inline-flex h-5 w-5 rounded-full object-contain bg-white align-text-bottom ring-1 ring-slate-200" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-[9px] font-bold text-slate-700 align-text-bottom',textContent:'--'}))">`
              : '<span class="mr-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-[9px] font-bold text-slate-700 align-text-bottom">--</span>')}
            <span class="font-semibold">${h(selectedStrength.team)}</span> | Spiele: ${selectedStrength.played} | Vertrauensfaktor (played/(played+8)): ${selectedStrength.shrink.toFixed(2)}
          </p>
          <p class="mt-1">Power: <span class="font-semibold">${selectedStrength.power.toFixed(2)}</span> | Ang/Def: <span class="font-semibold">${selectedStrength.att.toFixed(2)} / ${selectedStrength.def.toFixed(2)}</span> | Netto: <span class="font-semibold">${selectedStrength.netStrength.toFixed(2)}</span></p>
          <p class="mt-1">Heim Ang/Def: ${selectedStrength.attHome.toFixed(2)} / ${selectedStrength.defHome.toFixed(2)} | Auswärts Ang/Def: ${selectedStrength.attAway.toFixed(2)} / ${selectedStrength.defAway.toFixed(2)}</p>
        </div>
        ` : ''}
        <div class="max-w-full overflow-x-auto [-webkit-overflow-scrolling:touch]">
          <table class="w-full text-sm md:min-w-[760px]">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">#</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Logo</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Team</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Power</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Ang</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Def</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Netto (Ang/Def)</th>
              </tr>
            </thead>
            <tbody>${strengthRows}</tbody>
          </table>
        </div>
      </section>
      ` : ''}

      ${selectedTeam ? `
      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">Team-Entwicklung je Spieltag</h2>
        <p class="mb-3 text-sm text-slate-600">Für <span class="font-semibold">${h(selectedTeam)}</span> ab dem gewählten Stand (${projectionStartMd}. Spieltag): Ø Platz, PI-Band (${pi}%), Top3/Abstieg/Titel und eine einfache Sicherheitsschätzung. Teamstärken werden pro simuliertem Spieltag dynamisch auf Basis des aktuellen Simulationsstands nachkalibriert.</p>
        <div class="max-w-full overflow-x-auto [-webkit-overflow-scrolling:touch]">
          <table class="w-full text-sm md:min-w-[860px]">
            <thead class="text-slate-700">
              <tr class="border-b border-slate-200">
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Spieltag</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Ø Platz (StdAbw)</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">PI ${pi}%</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Top 3</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Abstieg</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Titel</th>
                <th class="px-2 py-2 text-left font-semibold whitespace-nowrap">Sicherheit</th>
              </tr>
            </thead>
            <tbody>${selectedTeamOutlookRows || '<tr><td colspan="7" class="px-2 py-3 text-slate-600">Keine zukünftigen Spieltage mehr im aktuellen Stand.</td></tr>'}</tbody>
          </table>
        </div>
      </section>
      ` : ''}

      ${selectedTeam ? `
      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">Szenario-Override pro Team</h2>
        <p class="mb-3 text-sm text-slate-600">Team-Auswahl kommt aus dem globalen Filter oben: <span class="font-semibold">${h(selectedTeam)}</span>.</p>
        <form method="get" action="/" class="grid gap-3 md:grid-cols-4">
          <div>
            <label class="mb-1 block text-sm text-slate-600">Szenario</label>
            <select name="scenario" class="w-full rounded-md border border-slate-300 px-3 py-2 text-sm">
              ${scenarioOptionHtml}
            </select>
          </div>
          <div class="md:col-span-3 flex items-end">
            <div class="flex gap-2">
              <button type="submit" class="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Szenario berechnen</button>
              <button type="submit" name="scenario" value="none" class="rounded-md bg-slate-200 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-300">Reset</button>
            </div>
          </div>
          <input type="hidden" name="team" value="${h(selectedTeam)}" />
          <input type="hidden" name="matchday" value="${h(matchdayFilter)}" />
          <input type="hidden" name="pi" value="${pi}" />
          <input type="hidden" name="snapshot" value="${h(snapshotFilter)}" />
          ${overrideHiddenInputs}
        </form>
        ${scenarioResult ? `
        <div class="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
          <p><span class="font-semibold">${h(selectedTeam)}</span> mit Szenario <span class="font-semibold">${h(scenarioLabel(scenario))}</span> (${scenarioResult.sims} Simulationen)</p>
          <p class="mt-1">Aktuell: ${currentPosByTeam.get(selectedTeam) || '-'}., ${currentPtsByTeam.get(selectedTeam) ?? '-'} Punkte</p>
          <p class="mt-1">Punkte: Ø ${scenarioResult.avgPts.toFixed(1)} | PI ${scenarioResult.pLow.toFixed(1)} - ${scenarioResult.pHigh.toFixed(1)}</p>
          <p class="mt-1">Positionen: bestmöglich ${scenarioResult.bestPos}. | schlechtestmöglich ${scenarioResult.worstPos}. | häufigste ${likelyLine}</p>
          <p class="mt-1">Top 2: ${fmtPct(scenarioResult.pTop2)} | Top 3: ${fmtPct(scenarioResult.pTop3)} | Abstiegszone: ${fmtPct(scenarioResult.pBottom3)}</p>
          <p class="mt-2 text-slate-600">Hinweis: Das Szenario überschreibt nur die Spiele des gewählten Teams; alle anderen Teams werden weiter modellbasiert simuliert.</p>
        </div>
        ` : '<p class="mt-3 text-sm text-slate-600">Wähle ein Szenario, um Positionskorridore zu berechnen.</p>'}
      </section>
      ` : ''}

      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 class="mb-3 text-lg font-semibold">So wird berechnet</h2>
        ${backtestBest ? `
        <div class="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          <p class="font-semibold text-slate-900">Modellgüte (Backtest)</p>
          <p class="mt-1">${h(backtestSeasons)} Saisons | Balanced Hit-Rate: <span class="font-semibold">${(backtestBalancedHitRate * 100).toFixed(1)}%</span> | ECE: <span class="font-semibold">${backtestEce.toFixed(4)}</span> | Spearman: <span class="font-semibold">${backtestSpearman.toFixed(3)}</span> | Pairwise: <span class="font-semibold">${(backtestPairwise * 100).toFixed(1)}%</span> | Top3-Hit: <span class="font-semibold">${(backtestTop3Hit * 100).toFixed(1)}%</span></p>
          <p class="mt-1">${h(backtestSeasons)} Saisons | LogLoss: <span class="font-semibold">${backtestLogLoss.toFixed(4)}</span> | Brier: <span class="font-semibold">${backtestBrier.toFixed(4)}</span> | Rank-MAE: <span class="font-semibold">${backtestRankMae.toFixed(2)}</span></p>
          <p class="mt-1 text-slate-600">Interpretation: Balanced Hit-Rate mittelt getrennt über Heim/Remis/Auswärts. ECE misst Kalibrierung (näher an 0 besser). Spearman/Pairwise/Top3-Hit messen die Tabellenreihenfolge, nicht nur 1X2-Tipps. LogLoss/Brier bewerten Wahrscheinlichkeitsqualität (kleiner besser). Rank-MAE ist der mittlere Platzfehler.</p>
          <p class="mt-1 text-slate-600">Zusatz: rohe Top-1 Trefferquote (ohne Klassengewichtung) = <span class="font-semibold">${(backtestHitRate * 100).toFixed(1)}%</span>.</p>
          <p class="mt-1 text-slate-600">Stand Backtest: <span class="font-mono">${h(fmtDateTimeDE(backtestGenerated))}</span>.</p>
        </div>
        ` : ''}
        <form method="get" action="/" class="mb-3 flex flex-wrap items-end gap-2 rounded-md border border-slate-200 bg-slate-50 p-3">
          <div>
            <label class="mb-1 block text-sm text-slate-600">PI-Korridor</label>
            <select name="pi" class="w-32 rounded-md border border-slate-300 px-3 py-2 text-sm">
              ${piOptions}
            </select>
          </div>
          <input type="hidden" name="team" value="${h(selectedTeam || '')}" />
          <input type="hidden" name="matchday" value="${h(matchdayFilter)}" />
          <input type="hidden" name="scenario" value="${h(scenario)}" />
          <input type="hidden" name="snapshot" value="${h(snapshotFilter)}" />
          ${overrideHiddenInputs}
          <button type="submit" class="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">PI anwenden</button>
        </form>
        <ul class="list-disc pl-5 text-sm text-slate-700 space-y-1">
          <li>Teamstärke aus aktuellen Ligadaten: Tore pro Spiel (Angriff) und Gegentore pro Spiel (Defensive), geglättet über <span class="font-mono">FORM_WEIGHT</span>.</li>
          <li>Match-Prognosen via Poisson-Modell: daraus entstehen Heimsieg/Remis/Auswärtssieg sowie xG-Schätzung.</li>
          <li>Tabellenwahrscheinlichkeiten aus Monte-Carlo-Simulationen: viele Saisondurchläufe mit dem realen Restspielplan.</li>
          <li>PI ist ein zentraler Prognosekorridor und konfigurierbar (80%, 90%, 95%).</li>
          <li>Delta vergleicht aktuellen Tabellenplatz mit erwarteter Endplatzierung.</li>
          <li>Szenario-Override wirkt nur auf das ausgewählte Team (z. B. „alle Heimspiele gewinnen“), Rest bleibt stochastisch modelliert.</li>
        </ul>
      </section>
    </div>
  </div>
  ${DEV_AUTORELOAD ? `<script>
  (function () {
    const bootTs = ${SERVER_BOOT_TS};
    async function check() {
      try {
        const r = await fetch('/__dev/version', { cache: 'no-store' });
        if (!r.ok) return;
        const j = await r.json();
        if (j && j.bootTs && j.bootTs !== bootTs) {
          window.location.reload();
        }
      } catch (_) {}
    }
    setInterval(check, 1500);
  })();
  </script>` : ''}
  <script>
    (function () {
      const labels = ${jsonForScript(mdLabels)};
      const series = ${jsonForScript(chartSeries)};
      const selectedTeam = ${jsonForScript(selectedTeam || null)};
      const p05Series = ${jsonForScript(piUpper)};
      const p95Series = ${jsonForScript(piLower)};
      const currentMd = ${Number(projectionStartMd || 0)};
      const iconByTeam = ${jsonForScript(chartIconByTeam)};
      const colorByTeam = ${jsonForScript(chartColorByTeam)};

      const ctx = document.getElementById('rankingChart');
      if (!ctx || !window.Chart) return;

      function hashHue(input) {
        let h = 0;
        const s = String(input || '');
        for (let i = 0; i < s.length; i += 1) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
        return Math.abs(h) % 360;
      }
      function teamColors(team) {
        const override = colorByTeam[team];
        if (override) {
          return {
            solid: (a = 1) => {
              const r = parseInt(override.slice(1, 3), 16);
              const g = parseInt(override.slice(3, 5), 16);
              const b = parseInt(override.slice(5, 7), 16);
              return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
            },
            dashed: (a = 1) => {
              const r = parseInt(override.slice(1, 3), 16);
              const g = parseInt(override.slice(3, 5), 16);
              const b = parseInt(override.slice(5, 7), 16);
              return 'rgba(' + Math.min(255, r + 24) + ',' + Math.min(255, g + 24) + ',' + Math.min(255, b + 24) + ',' + a + ')';
            },
            dot: override
          };
        }
        const key = iconByTeam[team] || team;
        const hue = hashHue(key);
        return {
          solid: (a = 1) => 'hsla(' + hue + ', 72%, 44%, ' + a + ')',
          dashed: (a = 1) => 'hsla(' + ((hue + 18) % 360) + ', 72%, 50%, ' + a + ')',
          dot: 'hsl(' + hue + ', 72%, 44%)'
        };
      }

      const datasets = [];
      for (const s of series) {
        const isSelected = s.team === selectedTeam;
        const c = teamColors(s.team);
        const baseColor = c.solid(isSelected ? 0.95 : 0.30);
        const projColor = c.dashed(isSelected ? 0.95 : 0.26);
        datasets.push({
          label: isSelected ? (s.team + ' (aktuell)') : undefined,
          data: s.actual,
          team: s.team,
          kind: 'actual',
          borderColor: baseColor,
          backgroundColor: baseColor,
          borderWidth: isSelected ? 3 : 1,
          pointRadius: 0,
          tension: 0.2
        });
        datasets.push({
          label: isSelected ? (s.team + ' (Projektion)') : undefined,
          data: s.projected,
          team: s.team,
          kind: 'projected',
          borderColor: projColor,
          backgroundColor: projColor,
          borderDash: [6, 6],
          borderWidth: isSelected ? 3 : 1,
          pointRadius: 0,
          tension: 0.2
        });
      }

      if (selectedTeam) {
        datasets.push({
          label: 'PI Obergrenze',
          data: p05Series,
          borderColor: 'rgba(22, 101, 52, 0.25)',
          backgroundColor: 'rgba(22, 101, 52, 0.16)',
          pointRadius: 0,
          borderWidth: 1,
          fill: false
        });
        datasets.push({
          label: 'PI Untergrenze',
          data: p95Series,
          borderColor: 'rgba(22, 101, 52, 0.25)',
          backgroundColor: 'rgba(22, 101, 52, 0.16)',
          pointRadius: 0,
          borderWidth: 1,
          fill: '-1'
        });
      }

      const iconImgs = {};
      for (const [team, url] of Object.entries(iconByTeam || {})) {
        if (!url) continue;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = url;
        iconImgs[team] = img;
      }

      const iconEndpointPlugin = {
        id: 'iconEndpointPlugin',
        afterDatasetsDraw(chart) {
          const { ctx } = chart;
          for (let i = 0; i < chart.data.datasets.length; i += 1) {
            const ds = chart.data.datasets[i];
            if (!ds || ds.kind !== 'projected') continue;
            const meta = chart.getDatasetMeta(i);
            if (!meta || meta.hidden || !meta.data || !meta.data.length) continue;
            let pointEl = null;
            for (let j = meta.data.length - 1; j >= 0; j -= 1) {
              const y = ds.data[j];
              if (y !== null && y !== undefined) {
                pointEl = meta.data[j];
                break;
              }
            }
            if (!pointEl) continue;
            const team = ds.team;
            const x = Math.min(pointEl.x + 10, chart.chartArea.right - 10);
            const y = pointEl.y;
            const radius = team === selectedTeam ? 8 : 6;
            const img = iconImgs[team];
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, Math.PI * 2);
            ctx.closePath();
            ctx.fillStyle = '#fff';
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = '#cbd5e1';
            ctx.stroke();
            if (img && img.complete && img.naturalWidth > 0) {
              ctx.beginPath();
              ctx.arc(x, y, radius - 0.5, 0, Math.PI * 2);
              ctx.closePath();
              ctx.clip();
              ctx.drawImage(img, x - radius, y - radius, radius * 2, radius * 2);
            } else {
              ctx.beginPath();
              ctx.arc(x, y, radius - 1, 0, Math.PI * 2);
              ctx.closePath();
              ctx.fillStyle = teamColors(team).dot;
              ctx.fill();
            }
            ctx.restore();
          }
        }
      };

      new Chart(ctx, {
        type: 'line',
        data: {
          labels,
          datasets
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          layout: { padding: { right: 22 } },
          scales: {
            y: {
              reverse: true,
              min: 1,
              max: 18,
              ticks: { stepSize: 1 },
              title: { display: true, text: 'Tabellenplatz' }
            },
            x: {
              ticks: { maxRotation: 0, minRotation: 0 },
              title: { display: true, text: 'Spieltag' }
            }
          },
          plugins: {
            legend: { position: 'top', labels: { filter: (item) => Boolean(item.text) } },
            tooltip: {
              mode: 'index',
              intersect: false,
              filter: (item) => {
                const ds = item.dataset || {};
                if (!ds.label) return false;
                if (String(ds.label).startsWith('PI ')) return true;
                if (!selectedTeam) return true;
                return String(ds.label).startsWith(selectedTeam + ' ');
              },
              callbacks: {
                label: (ctx) => {
                  const ds = ctx.dataset || {};
                  if (!ds.label) return null;
                  const y = ctx.parsed?.y;
                  if (y === null || y === undefined) return null;
                  return ds.label + ': ' + y;
                }
              }
            }
          }
        },
        plugins: [iconEndpointPlugin]
      });
    })();
  </script>
</body>
</html>`;
}

const app = new Hono();

app.get('/health', (c) => c.json({ ok: true, refreshRunning }));

app.get('/__dev/version', (c) => {
  if (!DEV_AUTORELOAD) return c.json({ error: 'not enabled' }, 404);
  return c.json({ bootTs: SERVER_BOOT_TS });
});

app.get('/api/summary', (c) => {
  let summary = readJson(SUMMARY_PATH, null);
  if (!summary) {
    try {
      summary = tryWriteBaselineSummaryFromFiles();
    } catch (_) {
      // keep null and return 404 below
    }
  }
  if (!summary) return c.json({ error: 'prediction summary not found' }, 404);
  const state = readJson(STATE_PATH, {});
  return c.json({ summary, state, refreshRunning });
});

app.post('/refresh', async (c) => {
  if (!REFRESH_TOKEN) {
    return c.json({ ok: false, message: 'refresh disabled (missing REFRESH_TOKEN)' }, 403);
  }
  const auth = c.req.header('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const token = c.req.header('x-refresh-token') || bearer;
  if (token !== REFRESH_TOKEN) {
    return c.json({ ok: false, message: 'unauthorized' }, 401);
  }
  if (refreshRunning) return c.json({ ok: false, message: 'refresh already running' }, 409);
  runRefresh('manual');
  return c.json({ ok: true });
});

app.get('/', (c) => {
  let summary = readJson(SUMMARY_PATH, null);
  const state = readJson(STATE_PATH, {});
  const currentTableRaw = readJson(CURRENT_TABLE_PATH, []);
  const remainingFixturesRaw = readJson(REMAINING_FIXTURES_PATH, []);
  const allFixtures = readJson(ALL_FIXTURES_PATH, []);
  const backtestReport = readJson(BACKTEST_REPORT_PATH, null);
  const teams = (Array.isArray(currentTableRaw) ? currentTableRaw : []).map((t) => t.team);
  const maxFinishedRound = getMaxFinishedRound(allFixtures, teams);
  const rawSnapshot = c.req.query('snapshot') || 'current';
  const snapshotNum = Number(rawSnapshot);
  const querySnapshot = rawSnapshot === 'current'
    ? 'current'
    : (Number.isInteger(snapshotNum) && snapshotNum >= 1 && snapshotNum <= maxFinishedRound ? String(snapshotNum) : 'current');
  const snapshotMd = querySnapshot === 'current' ? maxFinishedRound : Number(querySnapshot);

  const currentTable = querySnapshot === 'current'
    ? currentTableRaw
    : buildSnapshotTable(currentTableRaw, allFixtures, snapshotMd);
  const remainingFixtures = querySnapshot === 'current'
    ? remainingFixturesRaw
    : buildFutureFixturesForSnapshot(currentTableRaw, allFixtures, snapshotMd);

  const rawTeam = c.req.query('team');
  const selectedTeam = rawTeam ? canonicalTeamName(rawTeam, teams) : null;
  const rawScenario = c.req.query('scenario') || 'none';
  const allowedScenarios = new Set(['none', 'win_all', 'win_home_draw_away', 'draw_all', 'lose_all']);
  const queryScenario = allowedScenarios.has(rawScenario) ? rawScenario : 'none';
  const rawMatchday = c.req.query('matchday') || 'all';
  const matchdayNum = Number(rawMatchday);
  const queryMatchday = rawMatchday === 'all' ? 'all' : (Number.isInteger(matchdayNum) && matchdayNum >= 1 && matchdayNum <= 34 ? String(matchdayNum) : 'all');
  const queryPi = String(piBounds(c.req.query('pi') || '95').level);
  const url = new URL(c.req.url);
  const queryOverrideEntries = url.searchParams.getAll('ov').slice(0, 400);
  if (!summary) {
    try {
      summary = generateBaselineSummaryDoc(currentTableRaw, remainingFixturesRaw);
      writeJson(SUMMARY_PATH, summary);
    } catch (_) {
      // keep null and return 503 below
    }
  }
  if (!summary) {
    return c.html('<h1>Noch keine Prognosedaten</h1><p>Bitte zuerst `npm run refresh:prediction` ausführen.</p>', 503);
  }
  return c.html(renderPage(
    summary,
    state,
    currentTable,
    remainingFixtures,
    allFixtures,
    selectedTeam,
    queryScenario,
    queryMatchday,
    queryPi,
    queryOverrideEntries,
    backtestReport,
    querySnapshot
  ));
});

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  console.log(`Server listening on http://${info.address}:${info.port}`);

  // Startup behavior: seed data if missing, otherwise check scheduled window.
  if (!fs.existsSync(SUMMARY_PATH)) {
    runRefresh('startup-missing-data');
  } else if (shouldRefreshNow()) {
    runRefresh('startup-weekly-check');
  }

  setInterval(() => {
    if (shouldRefreshNow()) runRefresh('interval-weekly-check');
  }, REFRESH_CHECK_MS);
});
