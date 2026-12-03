/**
 * Best daily lineup: assign players to starting slots to maximize projected points.
 * This is an assignment problem; we solve it exactly with the Hungarian algorithm
 * (rosters are tiny, so it's instant).
 */
export interface LineupPlayer { key: number; eligible: number[]; value: number }
export interface LineupResult { slots: { slotId: number; key: number | null; value: number }[]; total: number }

export function bestLineup(slotCounts: { slotId: number; count: number }[], players: LineupPlayer[]): LineupResult {
  const slots: number[] = [];
  for (const { slotId, count } of slotCounts) for (let i = 0; i < count; i++) slots.push(slotId);
  const n = Math.max(slots.length, players.length);
  if (n === 0) return { slots: [], total: 0 };
  const BIG = 1e6;
  // cost[i][j]: slot i filled by player j (padded rows/cols cost 0)
  const cost: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      if (i >= slots.length || j >= players.length) return 0;
      const pl = players[j];
      return pl.eligible.includes(slots[i]) ? -Math.max(pl.value, 0) : BIG;
    }));
  const assign = hungarian(cost);
  const out = slots.map((slotId, i) => {
    const j = assign[i];
    const ok = j < players.length && cost[i][j] < BIG && players[j].value > 0;
    return { slotId, key: ok ? players[j].key : null, value: ok ? players[j].value : 0 };
  });
  return { slots: out, total: out.reduce((a, s) => a + s.value, 0) };
}

/** Classic O(n^3) Hungarian algorithm (min cost). Returns column assigned to each row. */
function hungarian(a: number[][]): number[] {
  const n = a.length;
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const ans = new Array(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j] > 0) ans[p[j] - 1] = j - 1;
  return ans;
}
