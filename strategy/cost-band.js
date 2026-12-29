// Cost-aware overlay for the sharpe-climb head book.
//
// One small, high-correlation change: take the book the head already
// computed and (1) skip trades too small to pay their own cost,
// (2) snap dust weights to zero, (3) tilt gross away from expensive
// pools (25 bps Raydium + thin depth) toward cheap ones (4 bps Orca +
// deep) while preserving total gross and every sign, and (4) move only
// part-way toward a new target each hour, so hourly target noise is
// not paid for at full turnover. Nothing here forecasts returns; it
// only spends less to hold nearly the same book, which is why the
// candidate stays highly correlated with the head (the paired test's
// standard error is small when rho is near 1).
//
// Pure and deterministic: no I/O, no clock, no randomness.

const GRID = 1000000;

export const OVERLAY_DEFAULTS = Object.freeze({
  // Trade only if |target - held| clears a band proportional to the
  // symbol's per-unit cost kappa: band = clamp(bandK * kappa, lo, hi).
  bandK: 2.0,
  bandLo: 0.003,
  bandHi: 0.03,
  // Weights below this are dust: holding them earns little and every
  // rebalance pays to resize them.
  dust: 0.006,
  // Fee/depth tilt strength: the most expensive symbol is scaled by
  // (1 - tilt), the cheapest by 1, linearly in normalised cost; the
  // book is then rescaled to its original gross.
  tilt: 0.2,
  // Partial adjustment toward the (banded, tilted) target per call.
  // 1 = jump straight there; smaller = smoother, cheaper, slower.
  lambda: 0.85,
});

// kappa_i: cost per unit weight traded, as in DESIGN.md "The market
// model": (fee + 2 bps) + $10,000 * sum over hops of 1 / depth.
// `costs` is an array aligned with `symbols`, precomputed by the caller
// (the head already estimates it in index.js estimateCost()).
export function applyCostAwareOverlay(held, target, costs, opts) {
  const o = opts || OVERLAY_DEFAULTS;
  const m = target.length;

  // 1) Cost tilt, gross- and sign-preserving.
  let cMin = Infinity;
  let cMax = -Infinity;
  for (let i = 0; i < m; i++) {
    if (costs[i] < cMin) cMin = costs[i];
    if (costs[i] > cMax) cMax = costs[i];
  }
  const span = cMax - cMin;
  const tilted = new Array(m);
  let grossTilted = 0;
  let grossTarget = 0;
  for (let i = 0; i < m; i++) {
    const rel = span > 0 ? (costs[i] - cMin) / span : 0;
    tilted[i] = target[i] * (1 - o.tilt * rel);
    grossTilted += Math.abs(tilted[i]);
    grossTarget += Math.abs(target[i]);
  }
  if (grossTilted > 0 && grossTarget > 0) {
    const restore = grossTarget / grossTilted;
    for (let i = 0; i < m; i++) tilted[i] *= restore;
  }

  // 2) Dust snap, 3) cost band, 4) partial adjustment.
  const out = new Array(m);
  for (let i = 0; i < m; i++) {
    let want = tilted[i];
    if (Math.abs(want) < o.dust && Math.abs(held[i]) < o.dust) want = 0;
    const band = Math.min(o.bandHi, Math.max(o.bandLo, o.bandK * costs[i]));
    if (Math.abs(want - held[i]) < band) {
      out[i] = held[i];
    } else {
      out[i] = held[i] + o.lambda * (want - held[i]);
    }
  }

  // 5) Contract: gross <= 1, weights on the 1e-6 grid (truncate toward
  // zero so rounding can never push gross over 1).
  let gross = 0;
  for (let i = 0; i < m; i++) gross += Math.abs(out[i]);
  const scale = gross > 1 ? 1 / gross : 1;
  for (let i = 0; i < m; i++) {
    out[i] = Math.trunc(out[i] * scale * GRID) / GRID;
  }
  return out;
}
