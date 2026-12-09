// routes/playerIds.js
// Player User IDs + ID Forgery alerts + change requests.
//
//  • Team owner (or admin) adds one or more IDs per player of their team.
//    Adding is instant.
//  • The most recently added ID is the one shown on the player's profile.
//  • EDIT and DELETE by a team owner are NOT applied directly: they create a
//    request (id_change_requests) that the admin approves or rejects in the
//    ID Forgery tab. Only on approval does the change happen. Admin's own
//    edit/delete is applied immediately.
//  • IDs are compared across ALL players, ignoring upper/lower case and the
//    separators - _ .  (ASAA-599432441 = asaa-599-432-441 = ASAA-599-432441).
//    A match with ANY ID of another player is saved and flagged in
//    id_forgery_alerts for the admin to review.
//  • Entirely separate tables — nothing here touches match records or stats.

import { Router } from "express"
import { z } from "zod"
import { query } from "../db/pool.js"
import { authenticate, adminOnly } from "../middleware/auth.js"

const router = Router()

// ── Tables ───────────────────────────────────────────────────────────────────
try {
  await query(`
    CREATE TABLE IF NOT EXISTS player_ids (
      id            SERIAL PRIMARY KEY,
      player_id     INT  NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      id_value      TEXT NOT NULL,
      id_normalized TEXT NOT NULL,
      created_at    TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (player_id, id_normalized)
    )
  `)
  await query(`CREATE INDEX IF NOT EXISTS idx_player_ids_norm   ON player_ids(id_normalized)`)
  await query(`CREATE INDEX IF NOT EXISTS idx_player_ids_player ON player_ids(player_id)`)
  await query(`
    CREATE TABLE IF NOT EXISTS id_forgery_alerts (
      id               SERIAL PRIMARY KEY,
      entry_id         INT NOT NULL REFERENCES player_ids(id) ON DELETE CASCADE,
      matched_entry_id INT NOT NULL REFERENCES player_ids(id) ON DELETE CASCADE,
      status           TEXT NOT NULL DEFAULT 'open',
      created_at       TIMESTAMPTZ DEFAULT NOW(),
      resolved_at      TIMESTAMPTZ,
      UNIQUE (entry_id, matched_entry_id)
    )
  `)
  await query(`
    CREATE TABLE IF NOT EXISTS id_change_requests (
      id          SERIAL PRIMARY KEY,
      entry_id    INT  NOT NULL REFERENCES player_ids(id) ON DELETE CASCADE,
      type        TEXT NOT NULL CHECK (type IN ('edit', 'delete')),
      new_value   TEXT,
      status      TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected | dismissed
      requested_by INT,
      created_at  TIMESTAMPTZ DEFAULT NOW(),
      decided_at  TIMESTAMPTZ
    )
  `)
  // Only one pending request per ID at a time
  await query(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_id_change_pending
    ON id_change_requests(entry_id) WHERE status = 'pending'
  `)
} catch (e) { console.error("[player_ids] migration:", e.message) }

// Comparison key: upper-case, with the separators - _ . removed
const normalize = (v) => v.trim().toUpperCase().replace(/[-_.]/g, "")

// Letters, digits and - _ . only (no spaces)
const valueSchema = z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9._-]+$/, "Use letters, numbers, - _ . only (no spaces)")

// Admin, or a team owner acting on their own team
function canManageTeam(user, teamId) {
  if (user?.role === "admin") return true
  return user?.teamId != null && Number(user.teamId) === Number(teamId)
}

// Re-run the cross-player comparison for one entry (used after an approved edit)
async function rebuildAlertsForEntry(entryId, playerId, norm) {
  await query(
    "DELETE FROM id_forgery_alerts WHERE entry_id = $1 OR matched_entry_id = $1",
    [entryId]
  )
  const matches = await query(
    "SELECT id FROM player_ids WHERE id_normalized = $1 AND player_id <> $2",
    [norm, playerId]
  )
  for (const m of matches.rows) {
    await query(
      `INSERT INTO id_forgery_alerts (entry_id, matched_entry_id) VALUES ($1, $2)
       ON CONFLICT (entry_id, matched_entry_id) DO NOTHING`,
      [entryId, m.id]
    )
  }
  return matches.rows.length
}

// Throws a { status, message } if `value` can't be used for this entry
async function checkEditable(entry, value) {
  const norm = normalize(value)
  if (norm.length < 2) throw Object.assign(new Error("ID must contain at least 2 letters or numbers"), { status: 400 })
  if (norm === entry.id_normalized) throw Object.assign(new Error("That is the same as the current ID."), { status: 400 })
  const dup = await query(
    "SELECT 1 FROM player_ids WHERE player_id = $1 AND id_normalized = $2 AND id <> $3",
    [entry.player_id, norm, entry.id]
  )
  if (dup.rows[0]) throw Object.assign(new Error("This player already has that ID."), { status: 409 })
  return norm
}

// Apply an edit to an entry + refresh its forgery alerts
async function applyEdit(entry, value) {
  const norm = await checkEditable(entry, value)
  await query(
    "UPDATE player_ids SET id_value = $1, id_normalized = $2 WHERE id = $3",
    [value.trim(), norm, entry.id]
  )
  return rebuildAlertsForEntry(entry.id, entry.player_id, norm)
}

async function getEntry(id) {
  const r = await query(
    `SELECT pi.id, pi.player_id, pi.id_value, pi.id_normalized, p.team_id
     FROM player_ids pi JOIN players p ON p.id = pi.player_id WHERE pi.id = $1`,
    [id]
  )
  return r.rows[0] || null
}

// GET /api/player-ids/team/:teamId — every player of the team with their IDs (newest first)
// Each ID carries its latest pending / rejected change request, if any.
router.get("/team/:teamId", authenticate, async (req, res, next) => {
  try {
    if (!canManageTeam(req.user, req.params.teamId)) {
      return res.status(403).json({ error: "Not your team" })
    }
    const players = await query(
      `SELECT id, name, alias, grade FROM players WHERE team_id = $1 ORDER BY name`,
      [req.params.teamId]
    )
    const ids = await query(
      `SELECT pi.id, pi.player_id AS "playerId", pi.id_value AS "value", pi.created_at AS "createdAt",
              r.id AS "reqId", r.type AS "reqType", r.new_value AS "reqNewValue", r.status AS "reqStatus"
       FROM player_ids pi
       JOIN players p ON p.id = pi.player_id
       LEFT JOIN LATERAL (
         SELECT id, type, new_value, status FROM id_change_requests
         WHERE entry_id = pi.id AND status IN ('pending', 'rejected')
         ORDER BY (status = 'pending') DESC, id DESC LIMIT 1
       ) r ON TRUE
       WHERE p.team_id = $1
       ORDER BY pi.created_at DESC, pi.id DESC`,
      [req.params.teamId]
    )
    const byPlayer = new Map()
    for (const r of ids.rows) {
      if (!byPlayer.has(r.playerId)) byPlayer.set(r.playerId, [])
      byPlayer.get(r.playerId).push({
        id: r.id, value: r.value, createdAt: r.createdAt,
        request: r.reqId ? { id: r.reqId, type: r.reqType, newValue: r.reqNewValue, status: r.reqStatus } : null,
      })
    }
    res.json(players.rows.map(p => ({ ...p, ids: byPlayer.get(p.id) || [] })))
  } catch (err) { next(err) }
})

// POST /api/player-ids — add an ID for a player (instant). Saved always; flagged if it matches another player's ID.
router.post("/", authenticate, async (req, res, next) => {
  try {
    const body = z.object({
      playerId: z.number().int().positive(),
      value:    valueSchema,
    }).parse(req.body)

    const pRes = await query("SELECT id, team_id FROM players WHERE id = $1", [body.playerId])
    const player = pRes.rows[0]
    if (!player) return res.status(404).json({ error: "Player not found" })
    if (!canManageTeam(req.user, player.team_id)) {
      return res.status(403).json({ error: "You can only add IDs for players in your own team." })
    }

    const norm = normalize(body.value)
    if (norm.length < 2) return res.status(400).json({ error: "ID must contain at least 2 letters or numbers" })
    const ins = await query(
      `INSERT INTO player_ids (player_id, id_value, id_normalized)
       VALUES ($1, $2, $3)
       ON CONFLICT (player_id, id_normalized) DO NOTHING
       RETURNING id, id_value AS "value", created_at AS "createdAt"`,
      [body.playerId, body.value.trim(), norm]
    )
    // Same player already has this ID → ignore silently
    if (!ins.rows[0]) return res.json({ duplicate: true })
    const entry = ins.rows[0]

    // Compare against EVERY ID of every OTHER player
    const matches = await query(
      `SELECT id FROM player_ids WHERE id_normalized = $1 AND player_id <> $2`,
      [norm, body.playerId]
    )
    for (const m of matches.rows) {
      await query(
        `INSERT INTO id_forgery_alerts (entry_id, matched_entry_id) VALUES ($1, $2)
         ON CONFLICT (entry_id, matched_entry_id) DO NOTHING`,
        [entry.id, m.id]
      )
    }
    res.status(201).json({ entry, flagged: matches.rows.length })
  } catch (err) { next(err) }
})

// PATCH /api/player-ids/:id — edit an ID.
//   admin      → applied immediately
//   team owner → creates an edit request for the admin to approve
router.patch("/:id", authenticate, async (req, res, next) => {
  try {
    const { value } = z.object({ value: valueSchema }).parse(req.body)
    const entry = await getEntry(req.params.id)
    if (!entry) return res.status(404).json({ error: "ID not found" })
    if (!canManageTeam(req.user, entry.team_id)) return res.status(403).json({ error: "Not your team" })

    if (req.user.role === "admin") {
      const flagged = await applyEdit(entry, value)
      return res.json({ updated: true, flagged })
    }

    await checkEditable(entry, value)
    const pending = await query(
      "SELECT 1 FROM id_change_requests WHERE entry_id = $1 AND status = 'pending'", [entry.id]
    )
    if (pending.rows[0]) return res.status(409).json({ error: "A request for this ID is already waiting for admin approval." })

    await query(
      `INSERT INTO id_change_requests (entry_id, type, new_value, requested_by)
       VALUES ($1, 'edit', $2, $3)`,
      [entry.id, value.trim(), req.user.id]
    )
    res.status(202).json({ requested: true })
  } catch (err) { next(err) }
})

// DELETE /api/player-ids/:id — delete an ID.
//   admin      → deleted immediately (its alerts / requests go with it)
//   team owner → creates a delete request for the admin to approve
router.delete("/:id", authenticate, async (req, res, next) => {
  try {
    const entry = await getEntry(req.params.id)
    if (!entry) return res.status(404).json({ error: "ID not found" })
    if (!canManageTeam(req.user, entry.team_id)) return res.status(403).json({ error: "Not your team" })

    if (req.user.role === "admin") {
      await query("DELETE FROM player_ids WHERE id = $1", [entry.id])
      return res.json({ success: true })
    }

    const pending = await query(
      "SELECT 1 FROM id_change_requests WHERE entry_id = $1 AND status = 'pending'", [entry.id]
    )
    if (pending.rows[0]) return res.status(409).json({ error: "A request for this ID is already waiting for admin approval." })

    await query(
      `INSERT INTO id_change_requests (entry_id, type, requested_by) VALUES ($1, 'delete', $2)`,
      [entry.id, req.user.id]
    )
    res.status(202).json({ requested: true })
  } catch (err) { next(err) }
})

// POST /api/player-ids/requests/:id/dismiss — team hides a rejected-request note
router.post("/requests/:id/dismiss", authenticate, async (req, res, next) => {
  try {
    const r = await query(
      `SELECT rq.id, p.team_id FROM id_change_requests rq
       JOIN player_ids pi ON pi.id = rq.entry_id JOIN players p ON p.id = pi.player_id
       WHERE rq.id = $1`, [req.params.id]
    )
    if (!r.rows[0]) return res.status(404).json({ error: "Request not found" })
    if (!canManageTeam(req.user, r.rows[0].team_id)) return res.status(403).json({ error: "Not your team" })
    await query("UPDATE id_change_requests SET status = 'dismissed' WHERE id = $1 AND status = 'rejected'", [req.params.id])
    res.json({ success: true })
  } catch (err) { next(err) }
})

// GET /api/player-ids/requests — admin: pending edit / delete requests
router.get("/requests", authenticate, adminOnly, async (req, res, next) => {
  try {
    const r = await query(
      `SELECT rq.id, rq.type, rq.new_value AS "newValue", rq.created_at AS "createdAt",
              pi.id AS "entryId", pi.id_value AS "currentValue",
              p.id AS "playerId", p.name AS "playerName", t.name AS "teamName"
       FROM id_change_requests rq
       JOIN player_ids pi ON pi.id = rq.entry_id
       JOIN players p     ON p.id = pi.player_id
       LEFT JOIN teams t  ON t.id = p.team_id
       WHERE rq.status = 'pending'
       ORDER BY rq.created_at DESC, rq.id DESC`
    )
    res.json(r.rows)
  } catch (err) { next(err) }
})

// PATCH /api/player-ids/requests/:id — admin: approve (applies the change) or reject
router.patch("/requests/:id", authenticate, adminOnly, async (req, res, next) => {
  try {
    const { action } = z.object({ action: z.enum(["approve", "reject"]) }).parse(req.body)
    const rq = (await query("SELECT * FROM id_change_requests WHERE id = $1", [req.params.id])).rows[0]
    if (!rq) return res.status(404).json({ error: "Request not found" })
    if (rq.status !== "pending") return res.status(409).json({ error: "This request was already decided." })

    if (action === "reject") {
      await query("UPDATE id_change_requests SET status = 'rejected', decided_at = NOW() WHERE id = $1", [rq.id])
      return res.json({ success: true, rejected: true })
    }

    const entry = await getEntry(rq.entry_id)
    if (!entry) return res.status(404).json({ error: "The ID no longer exists." })

    if (rq.type === "delete") {
      await query("DELETE FROM player_ids WHERE id = $1", [entry.id]) // cascades its requests + alerts
      return res.json({ success: true, deleted: true })
    }

    // edit
    const flagged = await applyEdit(entry, rq.new_value)
    await query("UPDATE id_change_requests SET status = 'approved', decided_at = NOW() WHERE id = $1", [rq.id])
    res.json({ success: true, updated: true, flagged })
  } catch (err) { next(err) }
})

// GET /api/player-ids/alerts?status=open|resolved — admin: ID forgery alerts
router.get("/alerts", authenticate, adminOnly, async (req, res, next) => {
  try {
    const status = req.query.status === "resolved" ? "resolved" : "open"
    const r = await query(
      `SELECT a.id, a.status, a.created_at AS "createdAt", a.resolved_at AS "resolvedAt",
              e.id  AS "entryId",        e.id_value AS "idValue",        e.player_id AS "playerId",
              p.name AS "playerName",    pt.name AS "playerTeam",
              m.id  AS "matchedEntryId", m.id_value AS "matchedIdValue", m.player_id AS "matchedPlayerId",
              mp.name AS "matchedPlayerName", mt.name AS "matchedPlayerTeam"
       FROM id_forgery_alerts a
       JOIN player_ids e ON e.id = a.entry_id
       JOIN players p    ON p.id = e.player_id
       LEFT JOIN teams pt ON pt.id = p.team_id
       JOIN player_ids m ON m.id = a.matched_entry_id
       JOIN players mp   ON mp.id = m.player_id
       LEFT JOIN teams mt ON mt.id = mp.team_id
       WHERE a.status = $1
       ORDER BY a.created_at DESC, a.id DESC`,
      [status]
    )
    res.json(r.rows)
  } catch (err) { next(err) }
})

// PATCH /api/player-ids/alerts/:id — admin: mark resolved / reopen
router.patch("/alerts/:id", authenticate, adminOnly, async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(["open", "resolved"]) }).parse(req.body)
    const r = await query(
      `UPDATE id_forgery_alerts
       SET status = $1, resolved_at = CASE WHEN $1 = 'resolved' THEN NOW() ELSE NULL END
       WHERE id = $2 RETURNING id`,
      [status, req.params.id]
    )
    if (!r.rows[0]) return res.status(404).json({ error: "Alert not found" })
    res.json({ success: true })
  } catch (err) { next(err) }
})

export default router