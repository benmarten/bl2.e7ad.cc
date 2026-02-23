#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const LEAGUE = process.env.OPENLIGA_LEAGUE || 'bl2';
const START_YEAR = Number(process.env.HIST_START_YEAR || 2008);
const END_YEAR = Number(process.env.HIST_END_YEAR || 2024);
const OVERWRITE = process.env.HIST_OVERWRITE === '1';
const OUT_DIR = path.join(__dirname, '..', 'data', 'historical');

function toName(startYear) {
  return `2bundesliga-${startYear}-${startYear + 1}.json`;
}

function pickFinalScore(match) {
  const results = Array.isArray(match?.matchResults) ? match.matchResults : [];
  if (!results.length) return { home: null, away: null };
  const final = [...results]
    .sort((a, b) => Number(a.resultOrderID || 0) - Number(b.resultOrderID || 0))
    .pop();
  const home = Number(final?.pointsTeam1);
  const away = Number(final?.pointsTeam2);
  return {
    home: Number.isFinite(home) ? home : null,
    away: Number.isFinite(away) ? away : null,
  };
}

function normalizeMatch(m) {
  const round = Number(m?.group?.groupOrderID || 0);
  const status = m?.matchIsFinished ? 'Finished' : 'Not Started';
  const score = pickFinalScore(m);

  return {
    match_id: String(m?.matchID || ''),
    league_id: '171',
    league_name: '2. Bundesliga',
    match_date: String(m?.matchDateTimeUTC || m?.matchDateTime || '').slice(0, 10),
    match_status: status,
    match_time: String(m?.matchDateTime || '').slice(11, 16) || '',
    match_hometeam_name: String(m?.team1?.teamName || ''),
    match_awayteam_name: String(m?.team2?.teamName || ''),
    match_hometeam_score: score.home === null ? '' : String(score.home),
    match_awayteam_score: score.away === null ? '' : String(score.away),
    match_round: String(round || ''),
    team_home_badge: m?.team1?.teamIconUrl || '',
    team_away_badge: m?.team2?.teamIconUrl || '',
    source: 'openligadb',
  };
}

function isRegularSeasonRow(row) {
  const r = Number(row.match_round || 0);
  return Number.isFinite(r) && r >= 1 && r <= 34;
}

async function fetchSeason(startYear) {
  const url = `https://api.openligadb.de/getmatchdata/${LEAGUE}/${startYear}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for season ${startYear}`);
  }
  const raw = await res.json();
  if (!Array.isArray(raw)) {
    throw new Error(`Unexpected response for season ${startYear}`);
  }

  const rows = raw
    .map(normalizeMatch)
    .filter((r) => r.match_hometeam_name && r.match_awayteam_name)
    .filter(isRegularSeasonRow)
    .sort((a, b) => {
      const ra = Number(a.match_round || 999);
      const rb = Number(b.match_round || 999);
      if (ra !== rb) return ra - rb;
      return String(a.match_date || '').localeCompare(String(b.match_date || ''));
    });

  return { rows, rawCount: raw.length };
}

async function main() {
  if (!Number.isFinite(START_YEAR) || !Number.isFinite(END_YEAR) || START_YEAR > END_YEAR) {
    throw new Error('Invalid HIST_START_YEAR/HIST_END_YEAR');
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  let written = 0;
  let skipped = 0;
  let failed = 0;

  for (let y = START_YEAR; y <= END_YEAR; y += 1) {
    const fileName = toName(y);
    const outPath = path.join(OUT_DIR, fileName);

    if (!OVERWRITE && fs.existsSync(outPath)) {
      console.log(`skip ${fileName} (exists)`);
      skipped += 1;
      continue;
    }

    try {
      const { rows, rawCount } = await fetchSeason(y);
      if (!rows.length) {
        console.log(`skip ${fileName} (no regular-season matches)`);
        skipped += 1;
        continue;
      }
      fs.writeFileSync(outPath, JSON.stringify(rows, null, 2));
      console.log(`ok   ${fileName} (${rows.length}/${rawCount} matches)`);
      written += 1;
    } catch (err) {
      console.log(`fail ${fileName}: ${err.message || err}`);
      failed += 1;
    }
  }

  console.log(`done: written=${written}, skipped=${skipped}, failed=${failed}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
