#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const START_YEAR = Number(process.env.HIST_START_YEAR || 1995);
const END_YEAR = Number(process.env.HIST_END_YEAR || 2005);
const OVERWRITE = process.env.HIST_OVERWRITE === '1';
const OUT_DIR = path.join(__dirname, '..', 'data', 'historical');

function fileName(startYear) {
  return `2bundesliga-${startYear}-${startYear + 1}.json`;
}

function seasonCode(startYear) {
  const a = String(startYear).slice(-2);
  const b = String(startYear + 1).slice(-2);
  return `${a}${b}`;
}

function splitCsv(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseDate(v) {
  const s = String(v || '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  let yy = Number(m[3]);
  if (yy < 100) yy = yy >= 70 ? (1900 + yy) : (2000 + yy);
  if (!Number.isFinite(dd) || !Number.isFinite(mm) || !Number.isFinite(yy)) return null;
  const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function normalizeRows(csvText, startYear) {
  const lines = String(csvText || '').split(/\r?\n/).filter((x) => x.length > 0);
  if (lines.length < 2) return [];
  const header = splitCsv(lines[0]);
  const idx = {
    date: header.indexOf('Date'),
    home: header.indexOf('HomeTeam'),
    away: header.indexOf('AwayTeam'),
    hg: header.indexOf('FTHG'),
    ag: header.indexOf('FTAG'),
  };
  if (Object.values(idx).some((i) => i < 0)) return [];

  const matches = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsv(lines[i]);
    if (cols.length < header.length) continue;
    const dateObj = parseDate(cols[idx.date]);
    const home = String(cols[idx.home] || '').trim();
    const away = String(cols[idx.away] || '').trim();
    const hg = Number(cols[idx.hg]);
    const ag = Number(cols[idx.ag]);
    if (!dateObj || !home || !away || !Number.isFinite(hg) || !Number.isFinite(ag)) continue;
    matches.push({
      dateObj,
      match_date: dateObj.toISOString().slice(0, 10),
      home,
      away,
      hg,
      ag,
    });
  }

  matches.sort((a, b) => a.dateObj - b.dateObj || a.home.localeCompare(b.home) || a.away.localeCompare(b.away));

  const out = [];
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const round = Math.floor(i / 9) + 1;
    out.push({
      match_id: `${startYear}-${i + 1}`,
      league_id: '171',
      league_name: '2. Bundesliga',
      match_date: m.match_date,
      match_status: 'Finished',
      match_time: '',
      match_hometeam_name: m.home,
      match_awayteam_name: m.away,
      match_hometeam_score: String(m.hg),
      match_awayteam_score: String(m.ag),
      match_round: String(round),
      team_home_badge: '',
      team_away_badge: '',
      source: 'football-data.co.uk',
    });
  }

  return out;
}

async function fetchSeason(startYear) {
  const code = seasonCode(startYear);
  const url = `https://www.football-data.co.uk/mmz4281/${code}/D2.csv`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const text = await res.text();
  const rows = normalizeRows(text, startYear);
  return { rows, url };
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
    const out = path.join(OUT_DIR, fileName(y));
    if (!OVERWRITE && fs.existsSync(out)) {
      console.log(`skip ${path.basename(out)} (exists)`);
      skipped += 1;
      continue;
    }

    try {
      const { rows, url } = await fetchSeason(y);
      if (!rows.length) {
        console.log(`skip ${path.basename(out)} (no rows from ${url})`);
        skipped += 1;
        continue;
      }
      fs.writeFileSync(out, JSON.stringify(rows, null, 2));
      console.log(`ok   ${path.basename(out)} (${rows.length} matches)`);
      written += 1;
    } catch (err) {
      console.log(`fail ${path.basename(out)}: ${err.message || err}`);
      failed += 1;
    }
  }

  console.log(`done: written=${written}, skipped=${skipped}, failed=${failed}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
