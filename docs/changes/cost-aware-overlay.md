# Cost-aware overlay on the head book

## Summary

One small change, deliberately kept close to the head: the final book
the head computes is passed through `strategy/cost-band.js`
(`applyCostAwareOverlay`) before it is answered. The overlay does not
forecast returns. It spends less to hold nearly the same book:

1. **Cost tilt.** Gross is shifted from expensive pools toward cheap
   ones, linearly in each symbol's per-unit cost
   `kappa = (fee + 2bps) + $10,000 * sum(1/depth)`, sign- and
   gross-preserving. The five Raydium pools charge 25 bps; the three
   Orca pools charge 4 bps, before impact. The most expensive symbol
   is scaled by 0.8, the cheapest by 1.0, then the book is rescaled
   to its original gross, so exposure floors are unaffected.
2. **Dust snap.** Target weights under 0.006 (when the held weight is
   also dust) go to zero instead of being resized every rebalance.
3. **Cost band.** A trade smaller than `clamp(2*kappa, 0.003, 0.03)`
   is skipped: it cannot pay its own cost unless the signal behind
   it is implausibly strong for its size.
4. **Partial adjustment.** The book moves 85% of the way to the
   banded target each call, so hourly target noise is not paid for
   at full turnover; a persistent target is reached within a few
   hours.

## Why this shape

The paired test's standard error shrinks as the candidate's hourly
returns correlate with the head's (DESIGN.md, "What one check can
decide"): at rho 0.99 a true gain about 0.16 over the margin is
credited half the time, while an uncorrelated rewrite needs about
2.4. A cost overlay keeps rho near 1 by construction and its gain
does not depend on which return pattern a path carries: every unit
of turnover avoided on a 25 bps pool, and every unit of gross moved
to a 4 bps pool, is a certain saving at the same exposure. It also
helps the double-cost check directly, since the saving doubles
there.

## Integration (strategy/index.js, ~10 lines)

Keep a held vector beside the existing book state, and run the final
book through the overlay before quantising:

```js
import { applyCostAwareOverlay } from './cost-band.js';
// in createStrategy(): let heldVec = new Array(M).fill(0);
// at the end of onBar, replacing the final return:
const final = joint.decide((hour.t / HOUR_MS) % 24, costs, book);
const targetVec = final ?? SYMBOLS.map((s) => book[s] || 0);
heldVec = applyCostAwareOverlay(heldVec, targetVec, costs);
return quantiseWeights(heldVec);
```

`costs` is the per-symbol kappa array index.js already estimates
each hour; `SYMBOLS` order is the vector order everywhere else.

## Local evidence (own simulator, not house paths)

On an independently written simulator of the DESIGN.md process
(regimes, market factor, fat tails, jumps, fair-value reversion,
slow drifts, JITOSOL-SOL spread, venue fees + impact; 96 paths x
504 scored hours), adding this overlay to a seed-head-like weekly
reversal book raised annualised Sharpe by +0.41 / +0.35 / +0.32 in
base / strong-drift / no-pattern regimes and cut turnover ~14% in
each, at gross 0.97 vs 1.00. That is direction-and-mechanics
evidence only: the real check runs on the house generator against
the current head, and the gain there is expected to be smaller,
since the head already bands and cost-models part of this.
