// services/leagueKnockoutAwards.js
//
// Awards for the Dshann League when the format is "League + Knockout".
// Positions come ONLY from the playoff bracket (never from the league table):
//
//   1st  Final winner                 12 BDR + trophy
//   2nd  Final loser                   9 BDR
//   3rd  Qualifier 2 loser             7 BDR
//   4th  Eliminator loser              5 BDR
//
// Correction-safe: every call converges to the right state. What was applied is
// remembered per player / per team (ledger tables), so calling it again, or after an
// admin corrects a result, only applies the difference and never doubles anything.
import { query } from "../db/pool.js"
import { recalcMarketValue } from "./marketValue.js"
import { reconcileTeamTrophy } from "./teamTrophyAwards.js"
import { reconcileTrophyRoster, awardOrReassignTrophy } from "./trophyAwards.js"

export const LK_PLACEMENTS = [
  { pos: 1, bdr: 12, label: "Team League Champion"  },
  { pos: 2, bdr: 9,  label: "Team League Runner-up" },
  { pos: 3, bdr: 7,  label: "Team League 3rd Place" },
  { pos: 4, bdr: 5,  label: "Team League 4th Place" },
]

;(async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS league_knockout_award_players (
        season_number INT NOT NULL,
        player_id     INT NOT NULL,
        bdr           INT NOT NULL,
        PRIMARY KEY (season_number, player_id)
      )`)
    await query(`
      CREATE TABLE IF NOT EXISTS league_knockout_award_teams (
        season_number INT NOT NULL,
        team_id       INT NOT NULL,
        pts           INT NOT NULL,
        PRIMARY KEY (season_number, team_id)
      )`)
  } catch (e) { console.error("[leagueKnockoutAwards] migration:", e.message) }
})()

const otherTeam = (m, id) => (id === m.team1_id ? m.team2_id : m.team1_id)

// Final positions straight from the bracket. Missing rounds are simply left out.
export async function getLeagueKnockoutPlacements(season) {
  const rows = (await query("SELECT * FROM team_league_playoffs WHERE season_number=$1", [season])).rows
  const by = Object.fromEntries(rows.map(r => [r.match_type, r]))
  const out = []
  const fin = by.final
  if (fin?.winner_team_id) {
    out.push({ teamId: fin.winner_team_id,                 ...LK_PLACEMENTS[0] })
    out.push({ teamId: otherTeam(fin, fin.winner_team_id), ...LK_PLACEMENTS[1] })
  }
  const q2 = by.qualifier2
  if (fin?.winner_team_id && q2?.winner_team_id) out.push({ teamId: otherTeam(q2, q2.winner_team_id), ...LK_PLACEMENTS[2] })
  const el = by.eliminator
  if (fin?.winner_team_id && el?.winner_team_id) out.push({ teamId: otherTeam(el, el.winner_team_id), ...LK_PLACEMENTS[3] })
  return out.filter(p => p.teamId)
}

async function adjustPlayerBdr(playerId, delta) {
  if (!delta) return
  await query(
    "UPDATE players SET bdr_points = GREATEST(0, bdr_points + $1), league_bdr = GREATEST(0, league_bdr + $1) WHERE id = $2",
    [delta, playerId]
  )
}
async function adjustTeamPts(teamId, delta) {
  if (!delta) return
  await query("UPDATE teams SET championship_pts = GREATEST(0, championship_pts + $1) WHERE id = $2", [delta, teamId])
}

// Remove everything the LEAGUE-ONLY (table-position) award handed out for a season.
// It must never apply once a knockout bracket exists — it gave the trophy and BDR to the
// team on top of the table, which may not even be in the playoffs.
export async function revokeLeagueOnlyAwards(season) {
  let revoked = 0

  // Player trophies
  const tro = (await query("SELECT player_id FROM player_trophies WHERE source_key = $1", [`tl-champion-league-only-s${season}`])).rows
  for (const r of tro) {
    await query("UPDATE players SET trophy2_count = GREATEST(0, trophy2_count - 1) WHERE id = $1", [r.player_id])
    await recalcMarketValue(r.player_id)
    revoked++
  }
  if (tro.length) await query("DELETE FROM player_trophies WHERE source_key = $1", [`tl-champion-league-only-s${season}`])

  // BDR (one breakdown row per player per season)
  const bdr = (await query(
    `SELECT b.id, b.player_id, b.amount, p.team_id
     FROM player_bdr_breakdown b JOIN players p ON p.id = b.player_id
     WHERE b.source_key LIKE $1`, [`ds_league_s${season}_player_%`])).rows
  const teamPts = new Map()
  for (const r of bdr) {
    await adjustPlayerBdr(r.player_id, -r.amount)
    if (r.team_id) teamPts.set(r.team_id, Math.max(teamPts.get(r.team_id) || 0, r.amount))
    revoked++
  }
  for (const [teamId, pts] of teamPts) await adjustTeamPts(teamId, -pts)
  if (bdr.length) await query("DELETE FROM player_bdr_breakdown WHERE source_key LIKE $1", [`ds_league_s${season}_player_%`])

  if (revoked) {
    await query("DELETE FROM app_settings WHERE key IN ('league_only_champion_team_id','league_champion_completed_at')")
    console.log(`[leagueKnockoutAwards] revoked ${revoked} league-only award row(s) for season ${season}`)
  }
  return revoked
}

// Apply (or re-apply after a correction) the playoff-based awards for a season.
export async function applyLeagueKnockoutAwards(season) {
  const placements = await getLeagueKnockoutPlacements(season)
  const champion = placements.find(p => p.pos === 1)
  if (!champion) return { skipped: "no final winner yet" }

  await revokeLeagueOnlyAwards(season)

  // Trophy: the champion's whole roster + the team trophy
  await reconcileTeamTrophy({ tournament: "team_league", teamId: champion.teamId, seasonNumber: season })
  const roster = (await query("SELECT id FROM players WHERE team_id = $1", [champion.teamId])).rows.map(r => r.id)
  await reconcileTrophyRoster({
    sourceKey: `league-knockout-final-s${season}`, trophyColumn: "trophy2_count", playerIds: roster, seasonNumber: season,
  })

  // Golden Boot (trophy6): top scorer over this season's Dshann League matches
  const gb = (await query(`
    SELECT p.id,
      COALESCE(SUM(CASE WHEN mr.player_id = p.id THEN mr.player_score
                        WHEN mr.opponent_id = p.id THEN mr.opponent_score ELSE 0 END), 0) AS goals,
      COALESCE(SUM(CASE WHEN mr.player_id = p.id THEN mr.opponent_score
                        WHEN mr.opponent_id = p.id THEN mr.player_score ELSE 0 END), 0) AS conceded
    FROM players p
    LEFT JOIN match_records mr
      ON (mr.player_id = p.id OR mr.opponent_id = p.id)
     AND mr.match_type::text = 'league' AND mr.season_number = $1
    GROUP BY p.id
    ORDER BY goals DESC, conceded ASC
    LIMIT 1`, [season])).rows[0]
  await awardOrReassignTrophy({
    sourceKey:    `team_league_golden_boot_season_${season}`,
    trophyColumn: "trophy6_count",
    playerId:     gb?.goals > 0 ? gb.id : null,
    seasonNumber: season,
  })

  // BDR + team points — diff against what this season already applied
  const applied = await query("SELECT 1 FROM league_knockout_award_players WHERE season_number=$1 LIMIT 1", [season])
  if (applied.rows.length === 0) {
    // Old code handed BDR out under these claims without recording who got what.
    // Adding on top would double it, so wait until the repair script has cleared them.
    const legacy = await query(
      "SELECT 1 FROM bdr_awards_log WHERE award_type IN ('league_knockout_champion_bdr','team_league_season') AND reference_id=$1", [season])
    if (legacy.rows.length) {
      console.warn(`[leagueKnockoutAwards] season ${season}: old-style BDR awards exist — run scripts/fix-dshann-league-awards.js --apply first. BDR not changed.`)
      return { skipped: "legacy awards present" }
    }
  }

  const wantPlayer = new Map()   // playerId -> { bdr, label }
  for (const p of placements) {
    const ps = (await query("SELECT id FROM players WHERE team_id = $1", [p.teamId])).rows
    for (const r of ps) wantPlayer.set(r.id, { bdr: p.bdr, label: p.label })
  }
  const havePlayer = new Map(
    (await query("SELECT player_id, bdr FROM league_knockout_award_players WHERE season_number=$1", [season]))
      .rows.map(r => [r.player_id, r.bdr]))

  for (const id of new Set([...wantPlayer.keys(), ...havePlayer.keys()])) {
    const want = wantPlayer.get(id)?.bdr || 0
    const had  = havePlayer.get(id) || 0
    const key  = `lk_playoff_s${season}_player_${id}`
    if (want !== had) await adjustPlayerBdr(id, want - had)
    await query("DELETE FROM player_bdr_breakdown WHERE source_key = $1", [key])
    if (want > 0) {
      await query(
        "INSERT INTO player_bdr_breakdown (player_id, amount, label, season_number, source_key) VALUES ($1,$2,$3,$4,$5)",
        [id, want, wantPlayer.get(id).label, season, key])
      await query(
        `INSERT INTO league_knockout_award_players (season_number, player_id, bdr) VALUES ($1,$2,$3)
         ON CONFLICT (season_number, player_id) DO UPDATE SET bdr = EXCLUDED.bdr`, [season, id, want])
    } else {
      await query("DELETE FROM league_knockout_award_players WHERE season_number=$1 AND player_id=$2", [season, id])
    }
  }

  const wantTeam = new Map(placements.map(p => [p.teamId, p.bdr]))
  const haveTeam = new Map(
    (await query("SELECT team_id, pts FROM league_knockout_award_teams WHERE season_number=$1", [season]))
      .rows.map(r => [r.team_id, r.pts]))
  for (const id of new Set([...wantTeam.keys(), ...haveTeam.keys()])) {
    const want = wantTeam.get(id) || 0
    const had  = haveTeam.get(id) || 0
    if (want !== had) await adjustTeamPts(id, want - had)
    if (want > 0) {
      await query(
        `INSERT INTO league_knockout_award_teams (season_number, team_id, pts) VALUES ($1,$2,$3)
         ON CONFLICT (season_number, team_id) DO UPDATE SET pts = EXCLUDED.pts`, [season, id, want])
    } else {
      await query("DELETE FROM league_knockout_award_teams WHERE season_number=$1 AND team_id=$2", [season, id])
    }
  }
  return { placements }
}