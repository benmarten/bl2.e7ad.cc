#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '.env') });
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const API_KEY = process.env.API_FOOTBALL_KEY || process.env.API_KEY;
const API_BASE = 'https://v3.football.api-sports.io';
const COUNTRY = process.env.API_COUNTRY || 'Germany';
const SEARCH = process.env.API_LEAGUE_SEARCH || '2. Bundesliga';
const SEASON = Number(process.env.API_SEASON || 2025);
const OPENLIGA_LEAGUE = process.env.OPENLIGA_LEAGUE || 'bl2';
const OPENLIGA_SEASON = Number(process.env.OPENLIGA_SEASON || SEASON);
const ALLOW_OPENLIGA_FALLBACK = process.env.ALLOW_OPENLIGA_FALLBACK !== '0';

const OUT_DIR = process.env.API_OUT_DIR || path.join(__dirname, 'data', 'current-season');
const TABLE_PATH = path.join(OUT_DIR, 'current-table.json');
const OUT_REMAINING_PATH = path.join(OUT_DIR, 'fixtures-remaining.openligadb.json');
const OUT_ALL_PATH = path.join(OUT_DIR, 'fixtures-all.openligadb.json');

function normalizeUmlauts(text) {
  return String(text || '')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe')
    .replace(/Ü/g, 'Ue')
    .replace(/ß/g, 'ss');
}

function parseRound(value) {
  const m = String(value || '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

function safeNum(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

async function requestApiSports(endpoint, params = {}) {
  if (!API_KEY) {
    throw new Error('Missing API key. Set API_FOOTBALL_KEY or API_KEY (checked .env and ../.env)');
  }

  const url = new URL(`${API_BASE}${endpoint}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)));

  const res = await fetch(url, {
    headers: {
      'x-apisports-key': API_KEY,
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status} for ${endpoint}: ${text.slice(0, 400)}`);
  }

  const body = await res.json();
  if (body.errors && Object.keys(body.errors).length > 0) {
    throw new Error(`API error for ${endpoint}: ${JSON.stringify(body.errors)}`);
  }

  return body;
}

function pickLeagueId(leaguesResponse) {
  const items = leaguesResponse.response || [];
  const exact = items.find((x) => {
    const name = (x.league?.name || '').toLowerCase();
    const country = (x.country?.name || '').toLowerCase();
    return name === '2. bundesliga' && country === 'germany';
  });
  if (exact) return exact.league.id;
  if (items.length > 0) return items[0].league.id;
  return null;
}

async function fetchAllApiSportsFixtures(leagueId, season) {
  const first = await requestApiSports('/fixtures', { league: leagueId, season, page: 1 });
  const totalPages = Number(first?.paging?.total || 1);
  const all = [...(first.response || [])];

  for (let page = 2; page <= totalPages; page += 1) {
    const next = await requestApiSports('/fixtures', { league: leagueId, season, page });
    all.push(...(next.response || []));
  }

  return all;
}

function mapStandingTableFromApiSports(standingsResponse) {
  const rows = standingsResponse?.response?.[0]?.league?.standings?.[0] || [];
  return rows.map((r) => ({
    team: normalizeUmlauts(r.team?.name || ''),
    played: Number(r.all?.played || 0),
    won: Number(r.all?.win || 0),
    drawn: Number(r.all?.draw || 0),
    lost: Number(r.all?.lose || 0),
    gf: Number(r.all?.goals?.for || 0),
    ga: Number(r.all?.goals?.against || 0),
    points: Number(r.points || 0),
  }));
}

function mapApiSportsFixtureRow(f) {
  const roundLabel = f.league?.round || null;
  const round = parseRound(roundLabel);
  const statusShort = String(f.fixture?.status?.short || '').toUpperCase();
  const finished = ['FT', 'AET', 'PEN'].includes(statusShort);
  const homeGoals = safeNum(f.goals?.home, null);
  const awayGoals = safeNum(f.goals?.away, null);

  return {
    matchId: f.fixture?.id || null,
    round,
    roundName: round ? `${round}. Spieltag` : roundLabel,
    date: f.fixture?.date || null,
    finished,
    homeTeam: normalizeUmlauts(f.teams?.home?.name || ''),
    homeIcon: f.teams?.home?.logo || null,
    awayTeam: normalizeUmlauts(f.teams?.away?.name || ''),
    awayIcon: f.teams?.away?.logo || null,
    homeGoals,
    awayGoals,
  };
}

function includeRegularSeasonOnlyApiSports(fixtures) {
  return fixtures.filter((f) => {
    const round = String(f.league?.round || '').toLowerCase();
    if (!round) return true;
    if (round.includes('regular season')) return true;
    if (/^\d+\.\s*spieltag$/i.test(round)) return true;
    return false;
  });
}

function rankTable(rows) {
  return [...rows].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const gdA = a.gf - a.ga;
    const gdB = b.gf - b.ga;
    if (gdB !== gdA) return gdB - gdA;
    if (b.gf !== a.gf) return b.gf - a.gf;
    return a.team.localeCompare(b.team);
  });
}

function tableFromFinishedFixtures(allNormalized) {
  const byTeam = new Map();
  const ensure = (team) => {
    if (!byTeam.has(team)) {
      byTeam.set(team, { team, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, points: 0 });
    }
    return byTeam.get(team);
  };

  for (const m of allNormalized) {
    ensure(m.homeTeam);
    ensure(m.awayTeam);
    if (!m.finished || m.homeGoals === null || m.awayGoals === null) continue;

    const h = byTeam.get(m.homeTeam);
    const a = byTeam.get(m.awayTeam);

    h.played += 1;
    a.played += 1;
    h.gf += m.homeGoals;
    h.ga += m.awayGoals;
    a.gf += m.awayGoals;
    a.ga += m.homeGoals;

    if (m.homeGoals > m.awayGoals) {
      h.won += 1;
      h.points += 3;
      a.lost += 1;
    } else if (m.awayGoals > m.homeGoals) {
      a.won += 1;
      a.points += 3;
      h.lost += 1;
    } else {
      h.drawn += 1;
      a.drawn += 1;
      h.points += 1;
      a.points += 1;
    }
  }

  return rankTable([...byTeam.values()]);
}

async function fetchFromOpenLiga() {
  const url = `https://api.openligadb.de/getmatchdata/${OPENLIGA_LEAGUE}/${OPENLIGA_SEASON}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from OpenLigaDB`);
  }

  const all = await res.json();
  if (!Array.isArray(all)) {
    throw new Error('Unexpected response from OpenLigaDB');
  }

  function pickFinalScore(match) {
    const results = Array.isArray(match.matchResults) ? match.matchResults : [];
    if (!results.length) return { homeGoals: null, awayGoals: null };
    const final = [...results].sort((a, b) => (Number(a.resultOrderID || 0) - Number(b.resultOrderID || 0))).pop();
    return {
      homeGoals: safeNum(final?.pointsTeam1, null),
      awayGoals: safeNum(final?.pointsTeam2, null),
    };
  }

  const allNormalized = all.map((m) => {
    const score = pickFinalScore(m);
    return {
      matchId: m.matchID,
      round: m.group?.groupOrderID || null,
      roundName: m.group?.groupName || null,
      date: m.matchDateTimeUTC || m.matchDateTime || null,
      finished: Boolean(m.matchIsFinished),
      homeTeam: normalizeUmlauts(m.team1?.teamName || ''),
      homeIcon: m.team1?.teamIconUrl || null,
      awayTeam: normalizeUmlauts(m.team2?.teamName || ''),
      awayIcon: m.team2?.teamIconUrl || null,
      homeGoals: score.homeGoals,
      awayGoals: score.awayGoals,
    };
  });

  return {
    source: 'openligadb',
    table: tableFromFinishedFixtures(allNormalized),
    fixtures: allNormalized,
    rawCount: all.length,
  };
}

async function fetchFromApiSports() {
  console.log(`Fetching league metadata for "${SEARCH}" in ${COUNTRY}...`);
  const leagues = await requestApiSports('/leagues', { country: COUNTRY, search: SEARCH, season: SEASON });
  const leagueId = pickLeagueId(leagues);
  if (!leagueId) {
    throw new Error(`No league found for country="${COUNTRY}" search="${SEARCH}" season=${SEASON}`);
  }

  console.log(`Using API-Sports league id=${leagueId}, season=${SEASON}`);
  const [standings, fixturesRaw] = await Promise.all([
    requestApiSports('/standings', { league: leagueId, season: SEASON }),
    fetchAllApiSportsFixtures(leagueId, SEASON),
  ]);

  const fixtures = includeRegularSeasonOnlyApiSports(fixturesRaw)
    .map(mapApiSportsFixtureRow)
    .filter((m) => m.homeTeam && m.awayTeam)
    .sort((a, b) => {
      const ra = Number(a.round || 999);
      const rb = Number(b.round || 999);
      if (ra !== rb) return ra - rb;
      return String(a.date || '').localeCompare(String(b.date || ''));
    });

  return {
    source: 'api-sports',
    table: mapStandingTableFromApiSports(standings),
    fixtures,
    rawCount: fixturesRaw.length,
  };
}

function saveOutputs(payload) {
  const remaining = payload.fixtures
    .filter((m) => !m.finished)
    .map(({ finished, homeGoals, awayGoals, ...rest }) => rest);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(TABLE_PATH, JSON.stringify(payload.table, null, 2));
  fs.writeFileSync(OUT_ALL_PATH, JSON.stringify(payload.fixtures, null, 2));
  fs.writeFileSync(OUT_REMAINING_PATH, JSON.stringify(remaining, null, 2));

  const byRound = {};
  for (const m of remaining) {
    const key = m.roundName || `Round ${m.round || 'Unknown'}`;
    byRound[key] = (byRound[key] || 0) + 1;
  }

  console.log(`Source: ${payload.source}`);
  console.log(`Fetched fixtures: ${payload.fixtures.length} (${payload.rawCount} raw)`);
  console.log(`Remaining: ${remaining.length}`);
  Object.entries(byRound)
    .sort((a, b) => {
      const na = parseInt((a[0].match(/\d+/) || [])[0] || '0', 10);
      const nb = parseInt((b[0].match(/\d+/) || [])[0] || '0', 10);
      return na - nb;
    })
    .forEach(([k, v]) => console.log(`${k}: ${v}`));

  console.log(`Saved: ${path.relative(__dirname, TABLE_PATH)}`);
  console.log(`Saved: ${path.relative(__dirname, OUT_REMAINING_PATH)}`);
  console.log(`Saved: ${path.relative(__dirname, OUT_ALL_PATH)}`);
}

async function main() {
  try {
    const payload = await fetchFromApiSports();
    saveOutputs(payload);
    return;
  } catch (err) {
    if (!ALLOW_OPENLIGA_FALLBACK) throw err;
    const msg = String(err?.message || err || 'unknown error');
    console.warn(`API-Sports unavailable: ${msg}`);
    console.warn('Falling back to OpenLigaDB...');
    const payload = await fetchFromOpenLiga();
    saveOutputs(payload);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
