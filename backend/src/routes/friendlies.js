// routes/friendlies.js
// "Friendly Matches Rivalry" — fully standalone record of friendly matches
// between two players. Uses its OWN tables (friendly_matches, friendly_series)
// and never reads from or writes to match_records, season records, BDR,
// trophies, form, market value or any other existing stat.
//
// Two formats:
//   • single match      → one row in friendly_matches
//   • best of 3 / 5     → one row in friendly_series + one friendly_matches row per game
//     (a series can stop early once a player has won more than half the games;
//      if every game is played and wins are level the series is drawn)
//
// Open to everyone (guests included) — no authenticate middleware.
// Edit / delete are only allowed for the player who recorded the match
// (player1_id), i.e. from the recording player's own profile page.

import { Router } from "express"
import { z } from "zod"
import { query, withTransaction } from "../db/pool.js"

const router = Router()

// ── Tables (created on startup if missing) ───────────────────────────────────
try {
  await query(`
    CREATE TABLE IF NOT EXISTS friendly_matches (
      id            SERIAL PRIMARY KEY,
      player1_id    INT  NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      player2_id    INT  NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      player1_score INT  NOT NULL CHECK (player1_score >= 0),
      player2_score INT  NOT NULL CHECK (player2_score >= 0),
      played_on     DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at    TIMESTAMPTZ DEFAULT NOW(),
      CHECK (player1_id <> player2_id)
    )
  `)
  await query(`
    CREATE TABLE IF NOT EXISTS friendly_series (
      id         SERIAL PRIMARY KEY,
      player1_id INT  NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      player2_id INT  NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      format     TEXT NOT NULL CHECK (format IN ('bo3', 'bo5')),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      CHECK (player1_id <> player2_id)
    )
  `)
  await query(`ALTER TABLE friendly_matches ADD COLUMN IF NOT EXISTS series_id INT REFERENCES friendly_series(id) ON DELETE CASCADE`)
  await query(`ALTER TABLE friendly_matches ADD COLUMN IF NOT EXISTS game_no   INT`)
  await query(`CREATE INDEX IF NOT EXISTS idx_friendly_p1     ON friendly_matches(player1_id)`)
  await query(`CREATE INDEX IF NOT EXISTS idx_friendly_p2     ON friendly_matches(player2_id)`)
  await query(`CREATE INDEX IF NOT EXISTS idx_friendly_series ON friendly_matches(series_id)`)
} catch (e) { console.error("[friendly_matches] migration:", e.message) }

// player1 = the player who recorded the match (the "uploader")
const SELECT = `
  SELECT f.id,
         f.player1_id    AS "player1Id",
         f.player2_id    AS "player2Id",
         f.player1_score AS "player1Score",
         f.player2_score AS "player2Score",
         f.played_on     AS "playedOn",
         f.created_at    AS "createdAt",
         f.series_id     AS "seriesId",
         f.game_no       AS "gameNo",
         s.format        AS "seriesFormat",
         p1.name AS "player1Name",
         p2.name AS "player2Name"
  FROM friendly_matches f
  LEFT JOIN friendly_series s ON s.id = f.series_id
  JOIN players p1 ON p1.id = f.player1_id
  JOIN players p2 ON p2.id = f.player2_id
`

const httpErr = (status, message) => Object.assign(new Error(message), { status })

// Re-express a game row from one player's point of view
function view(row, pid) {
  const mine = row.player1Id === pid
  const playerScore   = mine ? row.player1Score : row.player2Score
  const opponentScore = mine ? row.player2Score : row.player1Score
  return {
    id:            row.id,
    playedOn:      row.playedOn,
    createdAt:     row.createdAt,
    seriesId:      row.seriesId,
    gameNo:        row.gameNo,
    format:        row.seriesFormat,
    opponentId:    mine ? row.player2Id   : row.player1Id,
    opponentName:  mine ? row.player2Name : row.player1Name,
    playerScore,
    opponentScore,
    result: playerScore > opponentScore ? "win" : playerScore < opponentScore ? "loss" : "draw",
    // true only when THIS player recorded it → edit/delete allowed on their profile
    recordedByMe:   mine,
    recordedByName: row.player1Name,
  }
}

// Individual games (singles + every game inside a series)
function summarize(games) {
  const s = { played: games.length, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0 }
  for (const m of games) {
    if (m.result === "win") s.wins++
    else if (m.result === "loss") s.losses++
    else s.draws++
    s.goalsFor     += m.playerScore
    s.goalsAgainst += m.opponentScore
  }
  s.winRate = s.played ? Math.round((s.wins / s.played) * 1000) / 10 : 0
  return s
}

// Series results from the player's point of view
function seriesSummary(entries) {
  const out = {
    bo3: { played: 0, wins: 0, draws: 0, losses: 0 },
    bo5: { played: 0, wins: 0, draws: 0, losses: 0 },
  }
  for (const e of entries) {
    if (e.kind !== "series") continue
    const b = out[e.format]
    if (!b) continue
    b.played++
    if (e.result === "win") b.wins++
    else if (e.result === "loss") b.losses++
    else b.draws++
  }
  return out
}

// Turn game rows into display entries: singles stay single, series games are grouped
function buildEntries(games) {
  const entries = []
  const seriesMap = new Map()
  for (const g of games) {
    if (!g.seriesId) {
      entries.push({ kind: "single", ...g })
      continue
    }
    let s = seriesMap.get(g.seriesId)
    if (!s) {
      s = {
        kind: "series", id: g.seriesId, format: g.format,
        playedOn: g.playedOn, createdAt: g.createdAt,
        opponentId: g.opponentId, opponentName: g.opponentName,
        recordedByMe: g.recordedByMe, recordedByName: g.recordedByName,
        games: [],
      }
      seriesMap.set(g.seriesId, s)
      entries.push(s)
    }
    s.games.push(g)
  }
  for (const s of seriesMap.values()) {
    s.games.sort((a, b) => a.gameNo - b.gameNo)
    s.playerGames   = s.games.filter(g => g.result === "win").length
    s.opponentGames = s.games.filter(g => g.result === "loss").length
    s.drawnGames    = s.games.filter(g => g.result === "draw").length
    s.result = s.playerGames > s.opponentGames ? "win" : s.playerGames < s.opponentGames ? "loss" : "draw"
  }
  return entries
}

const scoreSchema = z.number().int().min(0).max(99)
const dateSchema  = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
const gamesSchema = z.array(z.object({ recorderScore: scoreSchema, opponentScore: scoreSchema })).min(1).max(5)

const SERIES_GAMES = { bo3: 3, bo5: 5 }

// A series may stop as soon as a player has won more than half the games.
// Otherwise every game must be played (level wins → drawn series).
function validateGames(format, games) {
  const n = SERIES_GAMES[format]
  const need = Math.floor(n / 2) + 1
  if (games.length > n) throw httpErr(400, `Best of ${n} has at most ${n} games.`)
  let pw = 0, ow = 0
  for (let i = 0; i < games.length; i++) {
    if (pw >= need || ow >= need) {
      throw httpErr(400, `The series was already decided after game ${i}. Remove the extra game(s).`)
    }
    if (games[i].recorderScore > games[i].opponentScore) pw++
    else if (games[i].recorderScore < games[i].opponentScore) ow++
  }
  const decided = pw >= need || ow >= need
  if (!decided && games.length < n) {
    throw httpErr(400, `Enter all ${n} games, or stop once a player has won ${need}.`)
  }
}

async function loadGames(whereSql, params, pid) {
  const r = await query(SELECT + ` ${whereSql} ORDER BY f.played_on DESC, f.id DESC`, params)
  const games = r.rows.map(row => view(row, pid))
  return { games, entries: buildEntries(games) }
}

// GET /api/friendlies/player/:id — everything for a player + per-opponent rivalries
router.get("/player/:id", async (req, res, next) => {
  try {
    const pid = parseInt(req.params.id)
    if (!pid) return res.status(400).json({ error: "Invalid player" })
    const { games, entries } = await loadGames(`WHERE f.player1_id = $1 OR f.player2_id = $1`, [pid], pid)

    const byOpp = new Map()
    for (const g of games) {
      if (!byOpp.has(g.opponentId)) byOpp.set(g.opponentId, { opponentId: g.opponentId, opponentName: g.opponentName, games: [] })
      byOpp.get(g.opponentId).games.push(g)
    }
    const rivalries = [...byOpp.values()]
      .map(o => ({
        opponentId: o.opponentId,
        opponentName: o.opponentName,
        ...summarize(o.games),
        series: seriesSummary(entries.filter(e => e.opponentId === o.opponentId)),
      }))
      .sort((a, b) => b.played - a.played)

    res.json({
      summary: { ...summarize(games), series: seriesSummary(entries) },
      rivalries,
      entries,
    })
  } catch (err) { next(err) }
})

// GET /api/friendlies/h2h/:p1/:p2 — head to head from p1's point of view
router.get("/h2h/:p1/:p2", async (req, res, next) => {
  try {
    const a = parseInt(req.params.p1), b = parseInt(req.params.p2)
    if (!a || !b || a === b) return res.status(400).json({ error: "Invalid players" })
    const { games, entries } = await loadGames(
      `WHERE (f.player1_id = $1 AND f.player2_id = $2) OR (f.player1_id = $2 AND f.player2_id = $1)`,
      [a, b], a
    )
    res.json({ summary: { ...summarize(games), series: seriesSummary(entries) }, entries })
  } catch (err) { next(err) }
})

// POST /api/friendlies — record a friendly (open to everyone)
//   { recordedById, opponentId, format: "single", recorderScore, opponentScore, playedOn? }
//   { recordedById, opponentId, format: "bo3"|"bo5", games: [{recorderScore, opponentScore}…], playedOn? }
router.post("/", async (req, res, next) => {
  try {
    const body = z.object({
      recordedById:  z.number().int().positive(),
      opponentId:    z.number().int().positive(),
      format:        z.enum(["single", "bo3", "bo5"]).default("single"),
      recorderScore: scoreSchema.optional(),
      opponentScore: scoreSchema.optional(),
      games:         gamesSchema.optional(),
      playedOn:      dateSchema,
    }).parse(req.body)

    if (body.recordedById === body.opponentId) {
      return res.status(400).json({ error: "Pick a different player as the opponent." })
    }

    if (body.format === "single") {
      if (body.recorderScore === undefined || body.opponentScore === undefined) {
        return res.status(400).json({ error: "Enter both scores." })
      }
      const r = await query(
        `INSERT INTO friendly_matches (player1_id, player2_id, player1_score, player2_score, played_on)
         VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE)) RETURNING id`,
        [body.recordedById, body.opponentId, body.recorderScore, body.opponentScore, body.playedOn ?? null]
      )
      return res.status(201).json({ id: r.rows[0].id })
    }

    // best of 3 / best of 5
    if (!body.games) return res.status(400).json({ error: "Enter the game scores." })
    validateGames(body.format, body.games)

    const seriesId = await withTransaction(async ({ query: q }) => {
      const s = await q(
        `INSERT INTO friendly_series (player1_id, player2_id, format) VALUES ($1, $2, $3) RETURNING id`,
        [body.recordedById, body.opponentId, body.format]
      )
      const id = s.rows[0].id
      for (let i = 0; i < body.games.length; i++) {
        await q(
          `INSERT INTO friendly_matches (player1_id, player2_id, player1_score, player2_score, played_on, series_id, game_no)
           VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7)`,
          [body.recordedById, body.opponentId, body.games[i].recorderScore, body.games[i].opponentScore,
           body.playedOn ?? null, id, i + 1]
        )
      }
      return id
    })
    res.status(201).json({ seriesId })
  } catch (err) { next(err) }
})

// PATCH /api/friendlies/series/:id — replace a series' games; only via the recording player's profile
router.patch("/series/:id", async (req, res, next) => {
  try {
    const body = z.object({
      recordedById: z.number().int().positive(),
      games:        gamesSchema,
      playedOn:     dateSchema,
    }).parse(req.body)

    const cur = await query("SELECT player1_id, player2_id, format FROM friendly_series WHERE id = $1", [req.params.id])
    const series = cur.rows[0]
    if (!series) return res.status(404).json({ error: "Series not found" })
    if (series.player1_id !== body.recordedById) {
      return res.status(403).json({ error: "Only the player who recorded this series can edit it (from their profile)." })
    }
    validateGames(series.format, body.games)

    const prev = await query("SELECT played_on FROM friendly_matches WHERE series_id = $1 ORDER BY game_no LIMIT 1", [req.params.id])
    const date = body.playedOn ?? prev.rows[0]?.played_on ?? null

    await withTransaction(async ({ query: q }) => {
      await q("DELETE FROM friendly_matches WHERE series_id = $1", [req.params.id])
      for (let i = 0; i < body.games.length; i++) {
        await q(
          `INSERT INTO friendly_matches (player1_id, player2_id, player1_score, player2_score, played_on, series_id, game_no)
           VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, $7)`,
          [series.player1_id, series.player2_id, body.games[i].recorderScore, body.games[i].opponentScore,
           date, req.params.id, i + 1]
        )
      }
    })
    res.json({ success: true })
  } catch (err) { next(err) }
})

// DELETE /api/friendlies/series/:id?recordedById=… — whole series, only via the recording player's profile
router.delete("/series/:id", async (req, res, next) => {
  try {
    const recordedById = parseInt(req.query.recordedById)
    const cur = await query("SELECT player1_id FROM friendly_series WHERE id = $1", [req.params.id])
    if (!cur.rows[0]) return res.status(404).json({ error: "Series not found" })
    if (!recordedById || cur.rows[0].player1_id !== recordedById) {
      return res.status(403).json({ error: "Only the player who recorded this series can delete it (from their profile)." })
    }
    await query("DELETE FROM friendly_series WHERE id = $1", [req.params.id]) // games cascade
    res.json({ success: true })
  } catch (err) { next(err) }
})

// PATCH /api/friendlies/:id — edit a SINGLE match; only via the recording player's profile
router.patch("/:id", async (req, res, next) => {
  try {
    const body = z.object({
      recordedById:  z.number().int().positive(),
      recorderScore: scoreSchema,
      opponentScore: scoreSchema,
      playedOn:      dateSchema,
    }).parse(req.body)

    const cur = await query("SELECT player1_id, series_id FROM friendly_matches WHERE id = $1", [req.params.id])
    if (!cur.rows[0]) return res.status(404).json({ error: "Friendly match not found" })
    if (cur.rows[0].series_id) return res.status(400).json({ error: "This game belongs to a series — edit the whole series." })
    if (cur.rows[0].player1_id !== body.recordedById) {
      return res.status(403).json({ error: "Only the player who recorded this match can edit it (from their profile)." })
    }
    await query(
      `UPDATE friendly_matches
       SET player1_score = $1, player2_score = $2, played_on = COALESCE($3::date, played_on)
       WHERE id = $4`,
      [body.recorderScore, body.opponentScore, body.playedOn ?? null, req.params.id]
    )
    res.json({ success: true })
  } catch (err) { next(err) }
})

// DELETE /api/friendlies/:id?recordedById=… — delete a SINGLE match, only via the recording player's profile
router.delete("/:id", async (req, res, next) => {
  try {
    const recordedById = parseInt(req.query.recordedById)
    const cur = await query("SELECT player1_id, series_id FROM friendly_matches WHERE id = $1", [req.params.id])
    if (!cur.rows[0]) return res.status(404).json({ error: "Friendly match not found" })
    if (cur.rows[0].series_id) return res.status(400).json({ error: "This game belongs to a series — delete the whole series." })
    if (!recordedById || cur.rows[0].player1_id !== recordedById) {
      return res.status(403).json({ error: "Only the player who recorded this match can delete it (from their profile)." })
    }
    await query("DELETE FROM friendly_matches WHERE id = $1", [req.params.id])
    res.json({ success: true })
  } catch (err) { next(err) }
})

export default router