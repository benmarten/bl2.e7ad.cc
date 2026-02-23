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
const OUT_DIR = process.env.API_OUT_DIR || path.join(__dirname, 'data', 'current-season');

if (!API_KEY) {
  console.error('Missing API key. Set API_FOOTBALL_KEY or API_KEY (checked .env and ../.env)');
  process.exit(1);
}

async function request(endpoint, params = {}) {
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

function writeJson(name, payload) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, name);
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
  return outPath;
}

async function main() {
  console.log(`Fetching league metadata for "${SEARCH}" in ${COUNTRY}...`);
  const leagues = await request('/leagues', { country: COUNTRY, search: SEARCH });
  const leagueId = pickLeagueId(leagues);

  if (!leagueId) {
    throw new Error(`No league found for country="${COUNTRY}" search="${SEARCH}"`);
  }

  console.log(`Using league id=${leagueId}, season=${SEASON}`);

  const [standings, fixturesFT, fixturesNS] = await Promise.all([
    request('/standings', { league: leagueId, season: SEASON }),
    request('/fixtures', { league: leagueId, season: SEASON, status: 'FT' }),
    request('/fixtures', { league: leagueId, season: SEASON, status: 'NS' }),
  ]);

  const stamp = new Date().toISOString();
  const meta = {
    fetchedAt: stamp,
    apiBase: API_BASE,
    country: COUNTRY,
    search: SEARCH,
    season: SEASON,
    leagueId,
    counts: {
      standings: standings.results || 0,
      fixturesFT: fixturesFT.results || 0,
      fixturesNS: fixturesNS.results || 0,
    },
  };

  const files = [
    writeJson('meta.json', meta),
    writeJson('leagues.raw.json', leagues),
    writeJson('standings.raw.json', standings),
    writeJson('fixtures-ft.raw.json', fixturesFT),
    writeJson('fixtures-ns.raw.json', fixturesNS),
  ];

  console.log('Saved files:');
  files.forEach((f) => console.log(`- ${path.relative(__dirname, f)}`));
  console.log('Done.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
