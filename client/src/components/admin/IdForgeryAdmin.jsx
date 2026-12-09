// components/admin/IdForgeryAdmin.jsx
// Admin → "ID Forgery" tab. Lists every case where an ID added for one player
// matches an ID of a different player (case-insensitive).
import { useState } from "react"
import { ShieldAlert, CheckCircle2, RotateCcw, Trash2, Pencil, X } from "lucide-react"
import { useIdForgeryAlerts, useSetIdAlertStatus, usePlayerIdMutations, useIdChangeRequests, useDecideIdRequest } from "../../lib/queries"
import { cn } from "../../lib/utils"

const fmt = (d) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""

function AlertCard({ a, resolved, setStatus, remove }) {
  return (
    <div className={cn(
      "rounded-xl border p-4 space-y-3",
      resolved ? "border-surface-border bg-pitch-800/40" : "border-rose-500/30 bg-rose-500/5"
    )}>
      <div className="flex items-start gap-3">
        <ShieldAlert className={cn("w-5 h-5 flex-shrink-0 mt-0.5", resolved ? "text-slate-500" : "text-rose-400")} />
        <div className="flex-1 min-w-0 space-y-1.5">
          <p className="text-sm text-white">
            ID added for{" "}
            <span className="font-bold">{a.playerName}</span>
            {a.playerTeam && <span className="text-slate-500"> ({a.playerTeam})</span>}{" "}
            <span className="font-mono text-xs bg-pitch-900 border border-surface-border rounded px-1.5 py-0.5 text-rose-300">{a.idValue}</span>
          </p>
          <p className="text-sm text-slate-300">
            matches{" "}
            <span className="font-bold text-white">{a.matchedPlayerName}</span>
            {a.matchedPlayerTeam && <span className="text-slate-500"> ({a.matchedPlayerTeam})</span>}'s ID{" "}
            <span className="font-mono text-xs bg-pitch-900 border border-surface-border rounded px-1.5 py-0.5 text-amber-300">{a.matchedIdValue}</span>
          </p>
          <p className="text-[11px] text-slate-600">
            Detected {fmt(a.createdAt)}{resolved && a.resolvedAt ? ` · Resolved ${fmt(a.resolvedAt)}` : ""}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 justify-end">
        <button
          onClick={() => { if (confirm(`Delete ID "${a.idValue}" added for ${a.playerName}? This also removes this alert.`)) remove.mutate(a.entryId) }}
          disabled={remove.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-400 text-xs hover:bg-rose-500/10 disabled:opacity-50">
          <Trash2 className="w-3.5 h-3.5" /> Delete added ID
        </button>
        {resolved ? (
          <button onClick={() => setStatus.mutate({ id: a.id, status: "open" })} disabled={setStatus.isPending}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-surface-border text-slate-300 text-xs hover:bg-pitch-700 disabled:opacity-50">
            <RotateCcw className="w-3.5 h-3.5" /> Reopen
          </button>
        ) : (
          <button onClick={() => setStatus.mutate({ id: a.id, status: "resolved" })} disabled={setStatus.isPending}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/30 text-emerald-400 text-xs hover:bg-emerald-500/10 disabled:opacity-50">
            <CheckCircle2 className="w-3.5 h-3.5" /> Mark resolved
          </button>
        )}
      </div>
    </div>
  )
}

function RequestCard({ r, decide }) {
  const isDelete = r.type === "delete"
  const [error, setError] = useState("")
  const act = async (action) => {
    setError("")
    if (action === "approve" && isDelete &&
        !confirm(`Approve: delete ID "${r.currentValue}" of ${r.playerName}?`)) return
    try { await decide.mutateAsync({ id: r.id, action }) }
    catch (e) { setError(e?.response?.data?.error || e?.message || "Failed") }
  }
  return (
    <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-4 space-y-3">
      <div className="flex items-start gap-3">
        {isDelete
          ? <Trash2 className="w-5 h-5 flex-shrink-0 mt-0.5 text-amber-400" />
          : <Pencil className="w-5 h-5 flex-shrink-0 mt-0.5 text-amber-400" />}
        <div className="flex-1 min-w-0 space-y-1.5">
          <p className="text-xs font-bold uppercase tracking-wide text-amber-400">
            {isDelete ? "Delete request" : "Edit request"}
          </p>
          <p className="text-sm text-white">
            <span className="font-bold">{r.playerName}</span>
            {r.teamName && <span className="text-slate-500"> ({r.teamName})</span>}
            {isDelete ? " — wants to delete ID " : " — wants to change ID "}
            <span className="font-mono text-xs bg-pitch-900 border border-surface-border rounded px-1.5 py-0.5 text-amber-300">{r.currentValue}</span>
            {!isDelete && (
              <>
                {" "}to{" "}
                <span className="font-mono text-xs bg-pitch-900 border border-surface-border rounded px-1.5 py-0.5 text-emerald-300">{r.newValue}</span>
              </>
            )}
          </p>
          <p className="text-[11px] text-slate-600">Requested {fmt(r.createdAt)}</p>
        </div>
      </div>
      {error && <p className="text-xs text-rose-400 text-right">{error}</p>}
      <div className="flex gap-2 justify-end">
        <button onClick={() => act("reject")} disabled={decide.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-400 text-xs hover:bg-rose-500/10 disabled:opacity-50">
          <X className="w-3.5 h-3.5" /> Reject
        </button>
        <button onClick={() => act("approve")} disabled={decide.isPending}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/30 text-emerald-400 text-xs hover:bg-emerald-500/10 disabled:opacity-50">
          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
        </button>
      </div>
    </div>
  )
}

export default function IdForgeryAdmin() {
  const [view, setView] = useState("open")
  const { data: open = [] }     = useIdForgeryAlerts("open")
  const { data: resolved = [] } = useIdForgeryAlerts("resolved")
  const { data: requests = [] } = useIdChangeRequests()
  const setStatus = useSetIdAlertStatus()
  const decide    = useDecideIdRequest()
  const { remove } = usePlayerIdMutations()

  const list = view === "open" ? open : resolved

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-rose-400" /> ID Forgery
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Alerts when an ID matches another player's ID (case and hyphens ignored), and edit / delete requests from teams waiting for your approval.
        </p>
      </div>

      <div className="flex gap-2">
        {[
          { v: "open",     label: "Open",            n: open.length },
          { v: "requests", label: "Change requests", n: requests.length },
          { v: "resolved", label: "Resolved",        n: resolved.length },
        ].map(({ v, label, n }) => (
          <button key={v} onClick={() => setView(v)}
            className={cn(
              "text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors",
              view === v
                ? "bg-violet-400/15 text-violet-300 border-violet-400/40"
                : "bg-pitch-800 text-slate-400 border-surface-border hover:text-white"
            )}>
            {label} <span className="ml-1 font-mono opacity-70">{n}</span>
          </button>
        ))}
      </div>

      {view === "requests" ? (
        requests.length === 0 ? (
          <div className="card p-8 text-center">
            <CheckCircle2 className="w-10 h-10 text-slate-700 mx-auto mb-3" />
            <p className="text-slate-500 font-semibold">No pending edit or delete requests</p>
          </div>
        ) : (
          <div className="space-y-3">
            {requests.map(r => <RequestCard key={r.id} r={r} decide={decide} />)}
          </div>
        )
      ) : list.length === 0 ? (
        <div className="card p-8 text-center">
          <CheckCircle2 className="w-10 h-10 text-slate-700 mx-auto mb-3" />
          <p className="text-slate-500 font-semibold">
            {view === "open" ? "No ID matches detected" : "No resolved alerts"}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {list.map(a => (
            <AlertCard key={a.id} a={a} resolved={view === "resolved"} setStatus={setStatus} remove={remove} />
          ))}
        </div>
      )}
    </div>
  )
}