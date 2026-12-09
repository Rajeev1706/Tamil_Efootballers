// components/team/PlayerIdTab.jsx
// Team dashboard → "Player ID" tab.
// Every player of the team needs at least one User ID. A player can have
// several; the most recently added one is shown on their profile.
import { useState } from "react"
import { IdCard, Plus, X, Pencil, Check, Clock, CheckCircle2, AlertCircle } from "lucide-react"
import { useTeamPlayerIds, usePlayerIdMutations } from "../../lib/queries"
import { cn } from "../../lib/utils"

function errMsg(err) {
  const d = err?.response?.data
  return d?.issues?.[0]?.message || d?.error || err?.message || "Failed to save"
}

function IdChip({ entry, isCurrent, mutations, onMessage }) {
  const [editing, setEditing] = useState(false)
  const [val, setVal]         = useState(entry.value)
  const req       = entry.request
  const pending   = req?.status === "pending"
  const rejected  = req?.status === "rejected"

  const sendEdit = async () => {
    const v = val.trim()
    if (!v || v === entry.value) { setEditing(false); return }
    try {
      await mutations.edit.mutateAsync({ id: entry.id, value: v })
      setEditing(false)
      onMessage("Edit request sent to the admin for approval.", false)
    } catch (err) { onMessage(errMsg(err), true) }
  }

  const sendDelete = async () => {
    if (!confirm(`Request the admin to delete ID "${entry.value}"? It stays until the admin approves.`)) return
    try {
      await mutations.remove.mutateAsync(entry.id)
      onMessage("Delete request sent to the admin for approval.", false)
    } catch (err) { onMessage(errMsg(err), true) }
  }

  const dismiss = () => mutations.dismiss.mutate(req.id)

  if (editing) {
    return (
      <div className="flex items-center gap-1.5 w-full">
        <input
          autoFocus type="text" value={val} maxLength={40}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") sendEdit(); if (e.key === "Escape") setEditing(false) }}
          className="flex-1 min-w-0 bg-pitch-800 border border-accent/40 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none"
        />
        <button onClick={sendEdit} disabled={mutations.edit.isPending}
          className="p-1.5 rounded-lg text-emerald-400 hover:bg-emerald-400/10 disabled:opacity-50" title="Send edit request">
          <Check className="w-4 h-4" />
        </button>
        <button onClick={() => { setEditing(false); setVal(entry.value) }}
          className="p-1.5 rounded-lg text-slate-400 hover:bg-pitch-700" title="Cancel">
          <X className="w-4 h-4" />
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <span className={cn(
        "inline-flex items-center gap-1.5 text-xs font-mono rounded-lg border pl-2.5 pr-1 py-1 self-start",
        isCurrent ? "text-accent bg-accent/10 border-accent/30" : "text-slate-300 bg-pitch-800 border-surface-border"
      )}>
        {entry.value}
        {isCurrent && <span className="text-[9px] font-sans uppercase tracking-wide opacity-70">current</span>}
        {!pending && (
          <>
            <button onClick={() => { setVal(entry.value); setEditing(true) }}
              className="p-0.5 rounded hover:bg-white/10 hover:text-white" title="Request edit">
              <Pencil className="w-3 h-3" />
            </button>
            <button onClick={sendDelete} disabled={mutations.remove.isPending}
              className="p-0.5 rounded hover:bg-rose-500/20 hover:text-rose-400 disabled:opacity-40" title="Request delete">
              <X className="w-3 h-3" />
            </button>
          </>
        )}
      </span>

      {pending && (
        <span className="inline-flex items-center gap-1 text-[10px] text-amber-400">
          <Clock className="w-3 h-3" />
          {req.type === "delete" ? "Delete pending admin approval" : `Edit to “${req.newValue}” pending admin approval`}
        </span>
      )}
      {rejected && (
        <span className="inline-flex items-center gap-1.5 text-[10px] text-rose-400">
          {req.type === "delete" ? "Delete request rejected" : "Edit request rejected"}
          <button onClick={dismiss} className="underline underline-offset-2 text-slate-500 hover:text-slate-300">dismiss</button>
        </span>
      )}
    </div>
  )
}

function PlayerIdCard({ player, mutations }) {
  const [value, setValue] = useState("")
  const [error, setError] = useState("")
  const [note, setNote]   = useState("")

  const add = async (e) => {
    e?.preventDefault()
    const v = value.trim()
    if (!v) { setError("Enter an ID"); return }
    setError(""); setNote("")
    try {
      const res = await mutations.add.mutateAsync({ playerId: player.id, value: v })
      if (res?.duplicate) setNote("This player already has that ID.")
      setValue("")
    } catch (err) { setError(errMsg(err)) }
  }

  const onMessage = (text, isError) => {
    if (isError) { setError(text); setNote("") } else { setNote(text); setError("") }
  }

  const hasId = player.ids.length > 0

  return (
    <div className={cn(
      "bg-surface rounded-2xl p-4 flex flex-col gap-3 border",
      hasId ? "border-surface-border" : "border-rose-500/40"
    )}>
      <div className="flex items-center gap-2">
        <span className={cn(
          "text-xs font-bold px-2 py-0.5 rounded-full",
          player.grade === "S" ? "bg-amber-500/20 text-amber-400" :
          player.grade === "A" ? "bg-blue-500/20 text-blue-400" :
          player.grade === "B" ? "bg-emerald-500/20 text-emerald-400" :
          "bg-slate-500/20 text-slate-400"
        )}>{player.grade}</span>
        <span className="text-sm font-semibold text-white truncate">{player.name}</span>
        {player.alias && <span className="text-xs text-slate-500 truncate">"{player.alias}"</span>}
        <span className={cn(
          "ml-auto text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full border flex-shrink-0",
          hasId
            ? "text-emerald-400 bg-emerald-400/10 border-emerald-400/25"
            : "text-rose-400 bg-rose-400/10 border-rose-400/25"
        )}>
          {hasId ? `${player.ids.length} ID${player.ids.length > 1 ? "s" : ""}` : "ID required"}
        </span>
      </div>

      {/* Existing IDs, newest first — edit / delete go to the admin for approval */}
      {hasId && (
        <div className="flex flex-col gap-2">
          {player.ids.map((entry, i) => (
            <IdChip key={entry.id} entry={entry} isCurrent={i === 0} mutations={mutations} onMessage={onMessage} />
          ))}
        </div>
      )}

      {/* Add an ID */}
      <form onSubmit={add} className="flex gap-2">
        <input
          type="text" value={value} onChange={(e) => setValue(e.target.value)}
          placeholder="Enter ID e.g. AAS-112"
          maxLength={40}
          className="flex-1 min-w-0 bg-pitch-800 border border-surface-border rounded-xl px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-accent/50"
        />
        <button type="submit" disabled={mutations.add.isPending}
          className="flex items-center gap-1 px-3 py-2 rounded-xl bg-accent text-pitch-900 text-sm font-bold hover:bg-accent/90 disabled:opacity-50">
          <Plus className="w-4 h-4" /> Add
        </button>
      </form>
      {error && <p className="text-xs text-rose-400">{error}</p>}
      {note  && <p className="text-xs text-amber-400">{note}</p>}
    </div>
  )
}

export default function PlayerIdTab({ teamId }) {
  const { data: players = [], isLoading } = useTeamPlayerIds(teamId)
  const mutations = usePlayerIdMutations()

  if (isLoading) return <p className="text-sm text-slate-500 text-center py-10">Loading…</p>

  if (!players.length) {
    return (
      <div className="text-center text-slate-500 py-16">
        <IdCard className="w-10 h-10 mx-auto mb-3 opacity-30" />
        <p className="text-sm">No players in your squad yet.</p>
      </div>
    )
  }

  const missing = players.filter(p => p.ids.length === 0).length

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white">Player IDs</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Add a User ID for every player. You can add more than one — the latest one shows on the player's profile. Editing or deleting an ID needs admin approval.
          </p>
        </div>
        <span className="text-xs text-slate-500 flex-shrink-0">{players.length} players</span>
      </div>

      {missing > 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-300">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {missing} of {players.length} player{missing > 1 ? "s" : ""} still need{missing === 1 ? "s" : ""} an ID.
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-300">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          Every player has an ID.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {players.map(p => <PlayerIdCard key={p.id} player={p} mutations={mutations} />)}
      </div>
    </div>
  )
}