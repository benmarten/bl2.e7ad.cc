#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const LEAGUE = process.env.OPENLIGA_LEAGUE || 'bl2';
const SEASON = Number(process.env.OPENLIGA_SEASON || 2025);
const OUT_DIR = process.env.API_OUT_DIR || path.join(__dirname, 'data', 'current-season');

async function main() {
  const url = `https://api.openligadb.de/getmatchdata/${LEAGUE}/${SEASON}`;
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
      homeGoals: Number.isFinite(Number(final?.pointsTeam1)) ? Number(final.pointsTeam1) : null,
      awayGoals: Number.isFinite(Number(final?.pointsTeam2)) ? Number(final.pointsTeam2) : null,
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
      homeTeam: m.team1?.teamName || null,
      homeIcon: m.team1?.teamIconUrl || null,
      awayTeam: m.team2?.teamName || null,
      awayIcon: m.team2?.teamIconUrl || null,
      homeGoals: score.homeGoals,
      awayGoals: score.awayGoals,
    };
  });

  const remaining = allNormalized
    .filter((m) => !m.finished)
    .map(({ finished, homeGoals, awayGoals, ...rest }) => rest);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, 'fixtures-remaining.openligadb.json');
  const outAllPath = path.join(OUT_DIR, 'fixtures-all.openligadb.json');
  fs.writeFileSync(outPath, JSON.stringify(remaining, null, 2));
  fs.writeFileSync(outAllPath, JSON.stringify(allNormalized, null, 2));

  const byRound = {};
  for (const m of remaining) {
    const key = m.roundName || `Round ${m.round || 'Unknown'}`;
    byRound[key] = (byRound[key] || 0) + 1;
  }

  console.log(`Fetched ${all.length} fixtures for ${LEAGUE} ${SEASON}.`);
  console.log(`Remaining: ${remaining.length}`);
  Object.entries(byRound)
    .sort((a, b) => {
      const na = parseInt((a[0].match(/\d+/) || [])[0] || '0', 10);
      const nb = parseInt((b[0].match(/\d+/) || [])[0] || '0', 10);
      return na - nb;
    })
    .forEach(([k, v]) => console.log(`${k}: ${v}`));
  console.log(`Saved: ${path.relative(__dirname, outPath)}`);
  console.log(`Saved: ${path.relative(__dirname, outAllPath)}`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
