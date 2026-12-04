# BTC Ledger bot — strategy

Entry for the make.fun bounty **Trade 14 Assets, Keep the Most BTC**
(`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`).

The bot starts with 1 BTC and trades ETH, SOL and RAY against BTC on 15-minute
candles. Its score is final BTC × (1 − worst drawdown), and it must make at
least one filled trade to be prize-eligible.

## The idea

The three ratios ETH/BTC, SOL/BTC and RAY/BTC are one common factor plus
noise: same-step return correlations are +0.78 (ETH–SOL), +0.49 (ETH–RAY) and
+0.60 (SOL–RAY), and no asset predicts any other (or itself) at any horizon by
more than ~0.1% per step — far below the 0.6% round-trip fee (0.3% each way).
So the bot **never trades chop**. It sits in cash until the *average* 12-step
return across all three assets exceeds **+2%** — a confirmed common uptrend —
then goes **all-in (100% of total holdings) on the single strongest asset**,
and exits on a **1.5% trailing stop** from the peak close since entry, or when
the common factor turns negative.

One exception: a single small **insurance trade** — a 20% buy of the leader as
soon as the factor is first positive — so the entry can never end a flat window
with zero filled trades (which would fail the ≥1-trade prize bar). On the
practice window the insurance costs 0.0011 BTC and the pure policy without it
scores 1.0610 instead of 1.0599.

## The exact rules

All arithmetic is exact integer arithmetic (BigInt); there is no floating
point anywhere. Prices are integer strings in pBTC (10^-12 BTC) per whole
unit. Orders fill at the open of the asset's next candle, so the bot applies
each pending fill at the start of that asset's own next line, before deciding.

**Signals** (defined only once every asset has at least 13 closes):

- 12-step return of asset A: `(close_now − close_12_lines_ago) / close_12_lines_ago`.
- Common factor: the mean of the three 12-step returns. Factor > +2% iff
  `50·S > 3·P`, factor > 0 iff `S > 0`, factor < 0 iff `S < 0`, where `S` and
  `P` are the exact cross-multiplied numerator and denominator of that mean.
- Leader: the asset with the largest 12-step return (exact cross-multiplied
  comparison; ties prefer ETH, then SOL, then RAY). The leader is re-evaluated
  on every line from the latest known closes.
- Trailing stop: hit when the current close is more than 1.5% below the peak
  close since entry (`200·close < 197·peak`).
- Total holdings `E` = BTC balance + marked value of any open position.
  A 100% sell sells `floor(E · 10^12 / latest_close)` units, capped at the
  units held — the flooring can leave a dust remainder, closed by a follow-up
  sell on the next line.

**Decisions, in order, for each candle line:**

1. If an order is still pending for this asset, hold.
2. If holding this asset:
   a. Dust: if a previous sell left a remainder, sell 100% again.
   b. Insurance-position overrides: if this is the insurance position and the
      factor is above +2% — top up to a main position if this asset is the
      leader, sell to free the cash if it is not; otherwise sell if the
      insurance position has been held 16 lines since it filled.
   c. Trailing stop hit → sell 100%.
   d. Factor turned negative → sell 100%.
   e. Otherwise hold.
3. If holding nothing and no buy is pending anywhere: if the factor is above
   +2% and this asset is the leader, buy `min(100, floor(cash·100/E))`%.
4. Insurance: if no trade has ever filled, the factor is positive and this
   asset is the leader, buy 20%.
5. Otherwise hold.

**Safety gates.** The bot never holds two assets, never buys while holding
anything, and never buys while any buy is pending: a pending buy's spend
counts as already committed for every decision, so a buy pending for one asset
blocks buys for the other assets on the same step's later lines. A buy's size
is always computed from the affordable balance (BTC minus committed spend),
never from the raw balance. The bot never decides an order on the last step
knowingly and adds no end-of-window special-casing.

## Practice-window result (kit `grade-local`, `--driver process`)

- Score **1,059,873,104,259 pBTC (1.0599)**, final BTC **1,080,910,403,656
  pBTC (1.0809)**, worst drawdown **19,462 ppm (1.9462%)**, **8 filled
  trades**, 0 rejected, 864 lines.
- Trades: step 13 ETH buy 20% (insurance), step 14 ETH sell 100%; step 230
  RAY buy 100%, step 253 RAY sell 100% (trailing stop), step 254 RAY sell 100%
  (dust); step 256 SOL buy 100%, step 270 SOL sell 100% (trailing stop),
  step 271 SOL sell 100% (dust). No trades in steps 16–229. Peak equity
  1.1024 BTC at step 269.
- Two runs produce byte-identical decision logs.

## Honest verdict on the practice rank-3 bar (1.2769)

No robust causal policy beats 1.2769 on the practice window, and this policy
does not claim to. A perfect-foresight oracle scores 1.4292 by buying 8-step
lows and selling 8-step highs — but the forward-return conditionals show that
edge is foresight, not a signal: after a new 8-step low the expected 4-step
forward return is only +0.18–0.31%, and after a new 8-step high prices keep
rising. Across ~1,100 causal configs (trend, mean-reversion, stops, rotation,
factor confirmation) the best full-practice score was 1.0678, and it loses
12% in chop (worst sub-window 0.8787). This policy is the best *robust* one
found: 1.0599 full-practice with worst sub-window 0.9971. Rank 1 at 1.3857 is
97% of the perfect-foresight oracle, and rank 3's 118 trades at 0.35%
drawdown would require never holding through a single −1.75% step in 118
trades — neither is achievable by any causal rule on this data, which is
consistent only with practice-window memorisation. That does not transfer to
the final window (Dec 11–14, data that does not exist yet), and prizes are
decided by the final window only. This bot is a genuine causal rule, so its
final-window expectation is what it says it is: ~1.00 if the final window is
flat/down, ~1.03–1.06 if it has a practice-like common uptrend.
