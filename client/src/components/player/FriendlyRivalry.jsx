// components/player/FriendlyRivalry.jsx
// "Friendly Matches Rivalry" — standalone panel on the player profile.
// Everything here lives in its own tables (friendly_matches / friendly_series);
// it never mixes with match history, season records, BDR or any other stat.
//
// Formats: single match, best of 3, best of 5.
// Anyone (guests too) can record a friendly from this player's profile.
// Matches recorded from THIS profile can be edited / deleted here.
import { useMemo, useRef, useEffect, useState } from "react"
import { Swords, Search, X, ChevronDown, ChevronLeft, ChevronRight, Pencil, Trash2, Check, Plus } from "lucide-react"
import { usePlayers, useFriendlies, useFriendlyMutations } from "../../lib/queries"
import { cn } from "../../lib/utils"

const PAGE_SIZE = 5

const FORMATS = [
  { value: "single", label: "Single match", games: 1 },
  { value: "bo3",    label: "Best of 3",    games: 3 },
  { value: "bo5",    label: "Best of 5",    games: 5 },
]
const FORMAT_LABEL = { bo3: "Best of 3", bo5: "Best of 5" }
const gamesFor = (fmt) => FORMATS.find(f => f.value === fmt)?.games ?? 1

const today = () => new Date().toLocaleDateString("en-CA") // YYYY-MM-DD, local time
const emptyRows = (n) => Array.from({ length: n }, () => ({ a: "", b: "" }))

const RESULT_STYLE = {
  win:  "bg-emerald-400/10 text-emerald-400 border-emerald-400/25",
  draw: "bg-amber-400/10 text-amber-400 border-amber-400/25",
  loss: "bg-rose-400/10 text-rose-400 border-rose-400/25",
}

const fmtDate = (d) =>
  d ? new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"

function errMsg(err) {
  const d = err?.response?.data
  return d?.issues?.[0]?.message || d?.error || err?.message || "Something went wrong"
}

// ── Series maths (mirrors the server rules) ──────────────────────────────────
// A series may stop once a player has won more than half the games;
// otherwise every game is needed (level wins → drawn series).
function seriesState(rows, n) {
  const need = Math.floor(n / 2) + 1
  const games = []
  const lockedFrom = [] // lockedFrom[i] = true when game i isn't needed (series already decided)
  let pw = 0, ow = 0, ended = false, error = ""

  for (let i = 0; i < n; i++) {
    const clinched = pw >= need || ow >= need
    lockedFrom[i] = clinched
    const { a, b } = rows[i]
    const filled  = a !== "" && b !== ""
    const partial = (a !== "" || b !== "") && !filled

    if (clinched) {
      if (a !== "" || b !== "") error = error || `Game ${i + 1} isn't needed — the series is already decided. Clear it.`
      continue
    }
    if (partial) { error = error || `Enter both scores for game ${i + 1}.`; ended = true; continue }
    if (!filled) { ended = true; continue }
    if (ended)   { error = error || `Fill the games in order (game ${i + 1} comes after an empty game).`; continue }

    const x = parseInt(a), y = parseInt(b)
    if (isNaN(x) || isNaN(y) || x < 0 || y < 0) { error = error || `Game ${i + 1}: enter valid scores.`; continue }
    games.push({ recorderScore: x, opponentScore: y })
    if (x > y) pw++
    else if (x < y) ow++
  }

  const decided = pw >= need || ow >= need
  if (!error) {
    if (games.length === 0) error = "Enter the game scores."
    else if (!decided && games.length < n) error = `Enter all ${n} games, or stop once a player has won ${need}.`
  }
  const draws = games.filter(g => g.recorderScore === g.opponentScore).length
  return { games, pw, ow, draws, decided, lockedFrom, error, need }
}

// ── Searchable player picker ─────────────────────────────────────────────────
function PlayerPicker({ players, value, onChange }) {
  const [open, setOpen]   = useState(false)
  const [q, setQ]         = useState("")
  const boxRef            = useRef(null)
  const inputRef          = useRef(null)

  useEffect(() => {
    const h = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) { setOpen(false); setQ("") } }
    document.addEventListener("mousedown", h)
    return () => document.removeEventListener("mousedown", h)
  }, [])

  const selected = players.find(p => p.id === value)
  const filtered = players.filter(p => p.name.toLowerCase().includes(q.toLowerCase()))

  return (
    <div ref={boxRef} className="relative w-full">
      <div
        role="button" tabIndex={0}
        onClick={() => { setOpen(o => !o); setTimeout(() => inputRef.current?.focus(), 50) }}
        onKeyDown={(e) => { if (e.key === "Enter") setOpen(o => !o) }}
        className="w-full flex items-center gap-2 bg-pitch-800 border border-surface-border rounded-xl px-3 py-2.5 text-sm cursor-pointer focus:outline-none focus:border-accent/40"
      >
        <Search className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
        <span className={cn("flex-1 truncate", selected ? "text-white" : "text-slate-500")}>
          {selected ? selected.name : "Search opponent…"}
        </span>
        {selected
          ? <X className="w-3.5 h-3.5 text-slate-500 hover:text-white flex-shrink-0"
              onClick={(e) => { e.stopPropagation(); onChange(null) }} />
          : <ChevronDown className={cn("w-3.5 h-3.5 text-slate-500 flex-shrink-0 transition-transform", open && "rotate-180")} />}
      </div>

      {open && (
        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-pitch-800 border border-surface-border rounded-xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-surface-border">
            <div className="flex items-center gap-2 bg-pitch-900 rounded-lg px-3 py-2">
              <Search className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
              <input
                ref={inputRef} type="text" value={q} onChange={(e) => setQ(e.target.value)}
                placeholder="Type to search…"
                className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
              />
            </div>
          </div>
          <div className="max-h-56 overflow-y-auto">
            {filtered.length === 0
              ? <p className="text-xs text-slate-500 text-center py-4">No players found</p>
              : filtered.map(p => (
                  <button
                    key={p.id} type="button"
                    onClick={() => { onChange(p.id); setOpen(false); setQ("") }}
                    className={cn(
                      "w-full text-left px-4 py-2.5 text-sm transition-colors",
                      p.id === value ? "bg-accent/15 text-accent font-semibold" : "text-white hover:bg-pitch-700"
                    )}
                  >
                    {p.name}
                    {p.team && <span className="text-xs text-slate-500 ml-2">{p.team}</span>}
                  </button>
                ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ScoreInput({ value, onChange, label, disabled }) {
  return (
    <input
      type="number" inputMode="numeric" min="0" max="99" value={value} aria-label={label} disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="w-14 bg-pitch-900 border border-surface-border rounded-lg px-2 py-2 text-sm text-center font-mono text-white focus:outline-none focus:border-accent/50 disabled:opacity-30"
    />
  )
}

function Stat({ label, value, cls }) {
  return (
    <div className="bg-pitch-800/60 border border-surface-border rounded-xl px-3 py-2.5 text-center">
      <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-0.5">{label}</p>
      <p className={cn("text-lg font-extrabold font-mono", cls || "text-white")}>{value}</p>
    </div>
  )
}

// W – D – L tile for a series format
function SeriesTile({ title, s }) {
  return (
    <div className="bg-pitch-800/60 border border-surface-border rounded-xl px-3 py-2.5 text-center">
      <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-0.5">{title} series</p>
      <p className="text-base font-extrabold font-mono">
        <span className="text-emerald-400">{s.wins}</span>
        <span className="text-slate-600"> – </span>
        <span className="text-amber-400">{s.draws}</span>
        <span className="text-slate-600"> – </span>
        <span className="text-rose-400">{s.losses}</span>
      </p>
      <p className="text-[10px] text-slate-600">won · drawn · lost</p>
    </div>
  )
}

// ── Game-by-game score entry for a best-of series ────────────────────────────
function GamesEditor({ n, rows, setRows, myName, oppName }) {
  const st = seriesState(rows, n)
  const set = (i, key, v) => setRows(rows.map((r, idx) => idx === i ? { ...r, [key]: v } : r))
  const first = (name) => (name || "").split(" ")[0]

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-center gap-3 text-[10px] text-slate-500">
        <span className="w-14 text-center truncate">{first(myName)}</span>
        <span className="w-4" />
        <span className="w-14 text-center truncate">{first(oppName)}</span>
      </div>
      {rows.map((r, i) => {
        const locked = st.lockedFrom[i]
        return (
          <div key={i} className="flex items-center justify-center gap-3">
            <span className="text-xs text-slate-500 w-14 text-right">Game {i + 1}</span>
            <ScoreInput value={r.a} onChange={(v) => set(i, "a", v)} label={`Game ${i + 1} your score`} disabled={locked} />
            <span className="text-slate-600">–</span>
            <ScoreInput value={r.b} onChange={(v) => set(i, "b", v)} label={`Game ${i + 1} opponent score`} disabled={locked} />
            <span className="text-[10px] text-slate-600 w-16">{locked ? "not needed" : ""}</span>
          </div>
        )
      })}
      <p className="text-center text-xs text-slate-400 pt-1">
        {st.games.length > 0 ? (
          <>
            Series: <span className="text-white font-semibold">{first(myName)} {st.pw} – {st.ow} {first(oppName)}</span>
            {st.decided
              ? <span className="text-emerald-400"> · {st.pw > st.ow ? first(myName) : first(oppName)} wins</span>
              : st.games.length >= n ? <span className="text-amber-400"> · series drawn</span> : null}
            {st.draws > 0 && <span className="text-slate-600"> · {st.draws} drawn game{st.draws > 1 ? "s" : ""}</span>}
          </>
        ) : (
          <span className="text-slate-600">Games stop once a player has won {st.need}.</span>
        )}
      </p>
    </div>
  )
}

// ── One single match row (with inline edit/delete when recorded from this profile) ──
function MatchRow({ m, playerId, mutations }) {
  const [editing, setEditing] = useState(false)
  const [mine, setMine]       = useState(String(m.playerScore))
  const [theirs, setTheirs]   = useState(String(m.opponentScore))
  const [date, setDate]       = useState(m.playedOn || today())
  const [error, setError]     = useState("")

  const save = async () => {
    const a = parseInt(mine), b = parseInt(theirs)
    if (isNaN(a) || isNaN(b)) { setError("Enter both scores"); return }
    try {
      await mutations.update.mutateAsync({ id: m.id, recordedById: playerId, recorderScore: a, opponentScore: b, playedOn: date })
      setEditing(false); setError("")
    } catch (e) { setError(errMsg(e)) }
  }

  const del = async () => {
    if (!confirm("Delete this friendly match result?")) return
    try { await mutations.remove.mutateAsync({ id: m.id, recordedById: playerId }) }
    catch (e) { setError(errMsg(e)) }
  }

  return (
    <div className="px-4 py-3 space-y-2">
      <div className="flex items-center gap-3">
        <span className="text-xs text-slate-600 w-20 flex-shrink-0">{fmtDate(m.playedOn)}</span>
        <div className="flex-1 min-w-0">
          <span className="text-[10px] uppercase tracking-wide text-slate-500">Single match</span>
          {!m.recordedByMe && (
            <span className="block text-[10px] text-slate-600">recorded by {m.recordedByName}</span>
          )}
        </div>

        {editing ? (
          <div className="flex items-center gap-1.5">
            <ScoreInput value={mine} onChange={setMine} label="Your score" />
            <span className="text-slate-600">–</span>
            <ScoreInput value={theirs} onChange={setTheirs} label="Opponent score" />
          </div>
        ) : (
          <span className="text-xs font-mono font-bold text-white px-2 py-0.5 rounded bg-pitch-800 border border-surface-border">
            {m.playerScore}-{m.opponentScore}
          </span>
        )}

        <span className={cn("text-xs font-bold px-2 py-0.5 rounded border w-14 text-center", RESULT_STYLE[m.result])}>
          {m.result.toUpperCase()}
        </span>

        {m.recordedByMe && (
          <div className="flex items-center gap-1 flex-shrink-0">
            {editing ? (
              <>
                <button onClick={save} disabled={mutations.update.isPending}
                  className="p-1.5 rounded-lg text-emerald-400 hover:bg-emerald-400/10 disabled:opacity-50" title="Save">
                  <Check className="w-4 h-4" />
                </button>
                <button onClick={() => { setEditing(false); setError("") }}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-pitch-700" title="Cancel">
                  <X className="w-4 h-4" />
                </button>
              </>
            ) : (
              <>
                <button onClick={() => setEditing(true)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-pitch-700" title="Edit">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button onClick={del} disabled={mutations.remove.isPending}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-400/10 disabled:opacity-50" title="Delete">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {editing && (
        <div className="flex items-center gap-2 pl-[5.75rem]">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
            className="bg-pitch-900 border border-surface-border rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent/50" />
        </div>
      )}
      {error && <p className="text-xs text-rose-400 pl-[5.75rem]">{error}</p>}
    </div>
  )
}

// ── One best-of series (header + game log, edit/delete whole series) ─────────
function SeriesRow({ s, player, mutations }) {
  const n = gamesFor(s.format)
  const [editing, setEditing] = useState(false)
  const [rows, setRows]       = useState(() => emptyRows(n))
  const [date, setDate]       = useState(s.playedOn || today())
  const [error, setError]     = useState("")

  const first = (name) => (name || "").split(" ")[0]

  const startEdit = () => {
    const r = emptyRows(n)
    s.games.forEach((g, i) => { r[i] = { a: String(g.playerScore), b: String(g.opponentScore) } })
    setRows(r); setDate(s.playedOn || today()); setError(""); setEditing(true)
  }

  const save = async () => {
    const st = seriesState(rows, n)
    if (st.error) { setError(st.error); return }
    try {
      await mutations.updateSeries.mutateAsync({ id: s.id, recordedById: player.id, games: st.games, playedOn: date })
      setEditing(false); setError("")
    } catch (e) { setError(errMsg(e)) }
  }

  const del = async () => {
    if (!confirm(`Delete this ${FORMAT_LABEL[s.format]} series and all its games?`)) return
    try { await mutations.removeSeries.mutateAsync({ id: s.id, recordedById: player.id }) }
    catch (e) { setError(errMsg(e)) }
  }

  return (
    <div className="px-4 py-3 space-y-2">
      <div className="flex items-center gap-3">
        <span className="text-xs text-slate-600 w-20 flex-shrink-0">{fmtDate(s.playedOn)}</span>
        <div className="flex-1 min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wide text-violet-300 bg-violet-400/10 border border-violet-400/25 rounded px-1.5 py-0.5">
            {FORMAT_LABEL[s.format]}
          </span>
          {!s.recordedByMe && (
            <span className="block text-[10px] text-slate-600 mt-1">recorded by {s.recordedByName}</span>
          )}
        </div>

        <span className="text-xs font-mono font-bold text-white px-2 py-0.5 rounded bg-pitch-800 border border-surface-border whitespace-nowrap">
          {first(player.name)} {s.playerGames}–{s.opponentGames} {first(s.opponentName)}
        </span>

        <span className={cn("text-xs font-bold px-2 py-0.5 rounded border w-14 text-center", RESULT_STYLE[s.result])}>
          {s.result.toUpperCase()}
        </span>

        {s.recordedByMe && (
          <div className="flex items-center gap-1 flex-shrink-0">
            {editing ? (
              <>
                <button onClick={save} disabled={mutations.updateSeries.isPending}
                  className="p-1.5 rounded-lg text-emerald-400 hover:bg-emerald-400/10 disabled:opacity-50" title="Save">
                  <Check className="w-4 h-4" />
                </button>
                <button onClick={() => { setEditing(false); setError("") }}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-pitch-700" title="Cancel">
                  <X className="w-4 h-4" />
                </button>
              </>
            ) : (
              <>
                <button onClick={startEdit}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-pitch-700" title="Edit series">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button onClick={del} disabled={mutations.removeSeries.isPending}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-400/10 disabled:opacity-50" title="Delete series">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {editing ? (
        <div className="rounded-xl border border-surface-border bg-pitch-800/40 p-3 space-y-3">
          <GamesEditor n={n} rows={rows} setRows={setRows} myName={player.name} oppName={s.opponentName} />
          <div className="flex items-center justify-center gap-2">
            <label className="text-xs text-slate-500">Date</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
              className="bg-pitch-900 border border-surface-border rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent/50" />
          </div>
        </div>
      ) : (
        // Game-by-game log
        <div className="flex flex-wrap gap-1.5 pl-[5.75rem]">
          {s.games.map(g => (
            <span key={g.id}
              className={cn("text-[11px] font-mono rounded border px-2 py-0.5", RESULT_STYLE[g.result])}
              title={`Game ${g.gameNo}`}>
              G{g.gameNo} {g.playerScore}-{g.opponentScore}
            </span>
          ))}
        </div>
      )}
      {error && <p className="text-xs text-rose-400 pl-[5.75rem]">{error}</p>}
    </div>
  )
}

export default function FriendlyRivalry({ player }) {
  const { data: playersData } = usePlayers()
  const { data, isLoading }   = useFriendlies(player.id)
  const mutations             = useFriendlyMutations()

  const [opponentId, setOpponentId] = useState(null)
  const [format, setFormat]   = useState("single")
  const [mine, setMine]       = useState("")
  const [theirs, setTheirs]   = useState("")
  const [rows, setRows]       = useState(() => emptyRows(3))
  const [date, setDate]       = useState(today())
  const [formError, setFormError] = useState("")
  const [showForm, setShowForm]   = useState(false)
  const [page, setPage]           = useState(0)

  const allPlayers = Array.isArray(playersData) ? playersData : (playersData?.players || [])
  const others = useMemo(
    () => allPlayers.filter(p => p.id !== player.id).sort((a, b) => a.name.localeCompare(b.name)),
    [allPlayers, player.id]
  )

  const summary   = data?.summary
  const rivalries = data?.rivalries || []
  const entries   = data?.entries   || []

  const selectedOpp  = others.find(p => p.id === opponentId)
  const h2hEntries   = opponentId ? entries.filter(e => e.opponentId === opponentId) : []
  const h2h          = rivalries.find(r => r.opponentId === opponentId)
  const totalPages   = Math.max(1, Math.ceil(h2hEntries.length / PAGE_SIZE))
  const safePage     = Math.min(page, totalPages - 1)
  const pageEntries  = h2hEntries.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  const hasSeries = (ser) => ser && (ser.bo3.played > 0 || ser.bo5.played > 0)
  const first = (name) => (name || "").split(" ")[0]

  const pickFormat = (f) => {
    setFormat(f); setFormError("")
    setRows(emptyRows(gamesFor(f)))
  }

  const resetForm = () => {
    setMine(""); setTheirs(""); setRows(emptyRows(gamesFor(format))); setDate(today()); setShowForm(false); setFormError("")
  }

  const submit = async (e) => {
    e.preventDefault()
    setFormError("")
    if (!opponentId) { setFormError("Select an opponent first."); return }

    try {
      if (format === "single") {
        const a = parseInt(mine), b = parseInt(theirs)
        if (isNaN(a) || isNaN(b) || a < 0 || b < 0) { setFormError("Enter both scores."); return }
        await mutations.create.mutateAsync({
          recordedById: player.id, opponentId, format: "single", recorderScore: a, opponentScore: b, playedOn: date,
        })
      } else {
        const st = seriesState(rows, gamesFor(format))
        if (st.error) { setFormError(st.error); return }
        await mutations.create.mutateAsync({
          recordedById: player.id, opponentId, format, games: st.games, playedOn: date,
        })
      }
      resetForm()
    } catch (err) { setFormError(errMsg(err)) }
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-4 border-b border-surface-border">
        <Swords className="w-4 h-4 text-amber-400" />
        <h2 className="text-base font-semibold text-white">Friendly Matches Rivalry</h2>
        <span className="ml-auto text-[10px] uppercase tracking-wide text-slate-500 hidden sm:inline">
          Separate record · not counted anywhere else
        </span>
      </div>

      <div className="p-5 space-y-5">
        {/* Overall friendly record — every game counts individually */}
        {summary && summary.played > 0 && (
          <div className="space-y-2">
            <div className="grid grid-cols-5 gap-2">
              <Stat label="Matches" value={summary.played} />
              <Stat label="Won" value={summary.wins} cls="text-emerald-400" />
              <Stat label="Drawn" value={summary.draws} cls="text-amber-400" />
              <Stat label="Lost" value={summary.losses} cls="text-rose-400" />
              <Stat label="Win %" value={`${summary.winRate}%`} />
            </div>
            {hasSeries(summary.series) && (
              <div className="grid grid-cols-2 gap-2">
                <SeriesTile title="Best of 3" s={summary.series.bo3} />
                <SeriesTile title="Best of 5" s={summary.series.bo5} />
              </div>
            )}
          </div>
        )}

        {/* Opponent picker */}
        <div className="space-y-2">
          <p className="text-xs text-slate-500 uppercase tracking-wide font-semibold">Pick an opponent</p>
          <PlayerPicker players={others} value={opponentId}
            onChange={(id) => { setOpponentId(id); setFormError(""); setShowForm(false); setPage(0) }} />
        </div>

        {/* Record a result — only once an opponent is selected */}
        {selectedOpp && (!showForm ? (
          <button
            onClick={() => { setFormError(""); setShowForm(true) }}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-accent/10 border border-accent/30 text-accent text-sm font-bold hover:bg-accent/20 transition-colors"
          >
            <Plus className="w-4 h-4" /> Record friendly result vs {selectedOpp.name}
          </button>
        ) : (
          <form onSubmit={submit} className="rounded-xl border border-surface-border bg-pitch-800/40 p-4 space-y-4">
            <p className="text-xs text-slate-400 text-center">
              Friendly vs <span className="text-white font-semibold">{selectedOpp.name}</span>
            </p>

            {/* Format */}
            <div className="grid grid-cols-3 gap-2">
              {FORMATS.map(f => (
                <button key={f.value} type="button" onClick={() => pickFormat(f.value)}
                  className={cn(
                    "py-2 rounded-xl border text-xs font-semibold transition-colors",
                    format === f.value
                      ? "bg-accent/15 text-accent border-accent/40"
                      : "bg-pitch-900 text-slate-400 border-surface-border hover:text-white"
                  )}>
                  {f.label}
                </button>
              ))}
            </div>

            {format === "single" ? (
              <div className="flex items-center justify-center gap-3">
                <div className="text-center">
                  <p className="text-[10px] text-slate-500 mb-1 max-w-[6rem] truncate">{player.name}</p>
                  <ScoreInput value={mine} onChange={setMine} label="Your score" />
                </div>
                <span className="text-slate-600 pt-4">–</span>
                <div className="text-center">
                  <p className="text-[10px] text-slate-500 mb-1 max-w-[6rem] truncate">{selectedOpp.name}</p>
                  <ScoreInput value={theirs} onChange={setTheirs} label="Opponent score" />
                </div>
              </div>
            ) : (
              <GamesEditor n={gamesFor(format)} rows={rows} setRows={setRows}
                myName={player.name} oppName={selectedOpp.name} />
            )}

            <div className="flex items-center justify-center gap-2">
              <label className="text-xs text-slate-500">Date</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
                className="bg-pitch-900 border border-surface-border rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent/50" />
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={resetForm}
                className="flex-1 py-2 rounded-xl border border-surface-border text-slate-400 text-sm hover:bg-pitch-700">
                Cancel
              </button>
              <button type="submit" disabled={mutations.create.isPending}
                className="flex-1 py-2 rounded-xl bg-accent text-pitch-900 text-sm font-bold hover:bg-accent/90 disabled:opacity-50">
                {mutations.create.isPending ? "Saving…" : format === "single" ? "Save result" : "Save series"}
              </button>
            </div>
            <p className="text-[10px] text-slate-600 text-center">
              Win, loss or draw is worked out from the score. Every game also counts in the match totals.
            </p>
          </form>
        ))}
        {formError && <p className="text-xs text-rose-400 text-center">{formError}</p>}

        {/* Head-to-head with selected opponent */}
        {selectedOpp && (
          <div className="rounded-xl border border-surface-border overflow-hidden">
            <div className="px-4 py-3 bg-pitch-800/50 border-b border-surface-border">
              <p className="text-sm font-semibold text-white text-center">
                {player.name} <span className="text-slate-500 mx-1">vs</span> {selectedOpp.name}
              </p>
            </div>
            {h2h ? (
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-4 gap-2">
                  <Stat label="Matches" value={h2h.played} />
                  <Stat label={`${first(player.name)} wins`} value={h2h.wins} cls="text-emerald-400" />
                  <Stat label="Draws" value={h2h.draws} cls="text-amber-400" />
                  <Stat label={`${first(selectedOpp.name)} wins`} value={h2h.losses} cls="text-rose-400" />
                </div>
                <div className="flex h-2 rounded-full overflow-hidden bg-pitch-800">
                  <div className="bg-emerald-500" style={{ width: `${(h2h.wins / h2h.played) * 100}%` }} />
                  <div className="bg-amber-400"   style={{ width: `${(h2h.draws / h2h.played) * 100}%` }} />
                  <div className="bg-rose-500"    style={{ width: `${(h2h.losses / h2h.played) * 100}%` }} />
                </div>
                <p className="text-xs text-slate-500 text-center">
                  Goals {h2h.goalsFor}–{h2h.goalsAgainst} · Win rate {h2h.winRate}%
                </p>

                {/* Series counts between these two */}
                {hasSeries(h2h.series) && (
                  <div className="space-y-2 pt-1">
                    {["bo3", "bo5"].map(k => h2h.series[k].played > 0 && (
                      <div key={k} className="flex items-center justify-between rounded-xl bg-pitch-800/60 border border-surface-border px-3 py-2.5">
                        <span className="text-xs font-semibold text-violet-300">{FORMAT_LABEL[k]} series</span>
                        <span className="text-sm font-mono font-bold">
                          <span className="text-white">{first(player.name)} </span>
                          <span className="text-emerald-400">{h2h.series[k].wins}</span>
                          <span className="text-slate-600"> – </span>
                          <span className="text-rose-400">{h2h.series[k].losses}</span>
                          <span className="text-white"> {first(selectedOpp.name)}</span>
                          {h2h.series[k].draws > 0 && (
                            <span className="text-xs text-amber-400 font-sans font-normal"> · {h2h.series[k].draws} drawn</span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="p-4 text-center text-sm text-slate-500">No friendlies played between them yet.</p>
            )}
          </div>
        )}

        {/* Hint until an opponent is chosen */}
        {!selectedOpp && (
          <p className="text-sm text-slate-500 text-center py-4">
            Search and select an opponent to see your head-to-head and log a friendly result.
          </p>
        )}

        {/* Previous matches vs the selected opponent — 5 per page (a series is one entry) */}
        {selectedOpp && (
          <div>
            <p className="text-xs text-slate-500 uppercase tracking-wide font-semibold mb-2">
              Friendlies vs {selectedOpp.name}
            </p>
            {isLoading ? (
              <p className="text-sm text-slate-500 text-center py-4">Loading…</p>
            ) : h2hEntries.length === 0 ? (
              <p className="text-sm text-slate-500 text-center py-4">No friendly matches recorded yet.</p>
            ) : (
              <>
                <div className="rounded-xl border border-surface-border divide-y divide-surface-border/50">
                  {pageEntries.map(e => e.kind === "series"
                    ? <SeriesRow key={`s${e.id}`} s={e} player={player} mutations={mutations} />
                    : <MatchRow  key={`m${e.id}`} m={e} playerId={player.id} mutations={mutations} />
                  )}
                </div>
                {totalPages > 1 && (
                  <div className="flex items-center justify-between mt-3">
                    <button
                      onClick={() => setPage(safePage - 1)} disabled={safePage === 0}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-surface-border text-xs text-slate-300 hover:bg-pitch-700 disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Previous
                    </button>
                    <span className="text-xs text-slate-500">
                      Page {safePage + 1} of {totalPages}
                    </span>
                    <button
                      onClick={() => setPage(safePage + 1)} disabled={safePage >= totalPages - 1}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-surface-border text-xs text-slate-300 hover:bg-pitch-700 disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}