// components/player/MatchHistory.jsx
// Match history card on the player profile:
//  • current season only
//  • filter chips per tournament (Overall / Weekly / Dshann League / Revolution / UCL / Duo)
//  • 5 results per page, paged inside the card
import { useState, useMemo } from "react"
import { ChevronLeft, ChevronRight, ChevronDown } from "lucide-react"
import { cn } from "../../lib/utils"

const PAGE_SIZE = 5

const FILTERS = [
  { value: "all",        label: "Overall"        },
  { value: "weekly",     label: "Weekly"         },
  { value: "league",     label: "Dshann League"  },
  { value: "revolution", label: "Revolution"     },
  { value: "ucl",        label: "UCL"            },
  { value: "duo",        label: "Duo Tournament" },
];
// Team knockout / league playoff games (Qualifier 2, Final set format, tiebreakers)
// belong to the Dshann League
const isPlayoff = (t) => t === "playoff_set" || t === "playoff_tiebreaker"
const matchesFilter = (m, f) =>
  f === "league" ? (m.matchType === "league" || isPlayoff(m.matchType)) : m.matchType === f

export default function MatchHistory({ player }) {
  const [filter, setFilter] = useState("all")
  const [page, setPage]     = useState(0)

  const allHistory   = player?.matchHistory || []
  const currentSeason = player?.currentSeason ?? null

  // Current season only
  const seasonMatches = useMemo(
    () => currentSeason == null ? allHistory : allHistory.filter(m => m.seasonNumber === currentSeason),
    [allHistory, currentSeason]
  )

  const counts = useMemo(() => {
    const c = { all: seasonMatches.length }
    for (const f of FILTERS) if (f.value !== "all") c[f.value] = seasonMatches.filter(m => matchesFilter(m, f.value)).length
    return c
  }, [seasonMatches])

  const filtered   = filter === "all" ? seasonMatches : seasonMatches.filter(m => matchesFilter(m, filter))
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage   = Math.min(page, totalPages - 1)
  const pageItems  = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  const pickFilter = (v) => { setFilter(v); setPage(0) }
  const activeLabel = FILTERS.find(f => f.value === filter)?.label

  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4 border-b border-surface-border">
        <h2 className="text-base font-semibold text-white">Match history</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {currentSeason != null ? `Season ${currentSeason}` : "Current season"} · {filtered.length} match{filtered.length === 1 ? "" : "es"}
          {filter !== "all" && ` · ${activeLabel}`}
        </p>
      </div>

      {/* Tournament filter dropdown */}
      <div className="px-5 pt-4">
        <div className="relative">
          <select
            value={filter} onChange={e => pickFilter(e.target.value)}
            className="w-full appearance-none bg-pitch-800 border border-surface-border rounded-xl pl-3 pr-8 py-2.5 text-sm text-white focus:outline-none focus:border-accent/40 transition-colors cursor-pointer"
          >
            {FILTERS.map(f => (
              <option key={f.value} value={f.value}>{f.label} ({counts[f.value]})</option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
      </div>

      {!filtered.length ? (
        <div className="px-5 py-12 text-center text-slate-500 text-sm">
          No matches logged yet{filter !== "all" ? ` in ${activeLabel}` : " this season"}.
        </div>
      ) : (
        <>
          <div className="mt-4 divide-y divide-surface-border/50 border-t border-surface-border/50">
            {pageItems.map(m => (
              <div key={m.id}
                className="flex items-center gap-4 px-5 py-3.5 hover:bg-surface-hover transition-colors">
                <span className="text-xs text-slate-600 w-14 flex-shrink-0">
                  {m.date
                    ? new Date(m.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
                    : "—"}
                </span>
                <div className="flex-1 min-w-0 flex items-center gap-2">
                  <span className="text-sm text-slate-300 truncate">vs {m.opponentName}</span>
                  {m.isWalkover ? (
                    <span className="text-xs font-bold text-orange-400 bg-orange-400/10 border border-orange-400/25 px-1.5 py-0.5 rounded flex-shrink-0">
                      WO
                    </span>
                  ) : m.playerScore !== null && m.playerScore !== undefined ? (
                    <span className="text-xs font-mono font-bold text-white px-1.5 py-0.5 rounded bg-pitch-800 border border-surface-border flex-shrink-0">
                      {m.playerScore}-{m.opponentScore}
                    </span>
                  ) : null}
                  {m.matchType && m.matchType !== "league" && (
                    <span className="text-xs text-slate-500 capitalize hidden sm:inline">
                      · {m.matchType.startsWith("playoff") ? "PLAYOFFS" : m.matchType.toUpperCase()}
                    </span>
                  )}
                </div>
                <span className={cn(
                  "text-xs font-bold px-2 py-0.5 rounded border flex-shrink-0",
                  m.isWalkoverGiven
                    ? "bg-orange-400/10 text-orange-400 border-orange-400/25"
                    : m.result === "win"  ? "bg-emerald-400/10 text-emerald-400 border-emerald-400/25"
                    : m.result === "draw" ? "bg-amber-400/10 text-amber-400 border-amber-400/25"
                    : "bg-rose-400/10 text-rose-400 border-rose-400/25"
                )}>
                  {m.isWalkoverGiven ? "WO" : m.result.toUpperCase()}
                </span>
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-5 py-3 border-t border-surface-border/50">
              <button
                onClick={() => setPage(safePage - 1)} disabled={safePage === 0}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-surface-border text-xs text-slate-300 hover:bg-pitch-700 disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Previous
              </button>
              <span className="text-xs text-slate-500">Page {safePage + 1} of {totalPages}</span>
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
  )
}