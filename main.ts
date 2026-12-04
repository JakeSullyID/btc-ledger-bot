// btc-ledger-bot — BTC Ledger bounty entry (u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).
//
// Hand-written from POLICY-SPEC.md. The idea: the three ratios ETH/BTC, SOL/BTC and
// RAY/BTC share one common factor plus noise, and no asset predicts any other (or
// itself) by more than ~0.1%/step, far below the 0.6% round-trip fee. So the bot
// never trades chop: it sits in BTC until the average 12-step return across all
// three assets exceeds +2% (a confirmed common uptrend), then goes all-in on the
// single strongest asset, and exits on a 1.5% trailing stop from the peak close
// since entry, or when the common factor turns negative. One small insurance
// trade (20% of holdings on the leader as soon as the factor is first positive)
// guarantees the entry never ends a flat window with zero filled trades.
//
// Protocol: one JSON candle line per stdin line, one JSON decision per stdout
// line, exit at EOF. All money/price math is exact BigInt arithmetic — no
// floating point anywhere. Deterministic: no randomness, no clock, no network,
// no file writes.
//
// Node 22, stdlib only, erasable TypeScript (no imports, no enums, no
// namespaces, no parameter properties).

type AssetName = "ETH" | "SOL" | "RAY";
type OrderSide = "buy" | "sell";

interface PendingOrder {
  side: OrderSide;
  amount: bigint;
  t: number;
}

interface AssetBook {
  closes: bigint[];
  held: bigint;
  peak: bigint;
  pending: PendingOrder | null;
  dusty: boolean;
  latest: bigint;
}

const ASSETS: AssetName[] = ["ETH", "SOL", "RAY"];
const STEP_MS = 900000;
const SCALE = 1000000000000n; // 1e12: pBTC per BTC, and 1e-12 units per whole unit
const FEE_NUM = 9970n; // 0.3% fee: keep 9970/10000 of the value
const FEE_DEN = 10000n;
const LOOKBACK = 12; // 12-step returns; need 13 closes before the factor exists
const MIN_CLOSES = LOOKBACK + 1;
const START_CASH = 1000000000000n; // 1 BTC, in pBTC
const MIN_PCT = 20; // smallest tradable share of total holdings
const FULL_PCT = 100;
const INSURANCE_PCT = 20; // size of the one insurance buy
const INSURANCE_MAX_HOLD = 16; // insurance position is sold after 16 lines at most

function freshBook(): AssetBook {
  return { closes: [], held: 0n, peak: 0n, pending: null, dusty: false, latest: 0n };
}

let cash: bigint = START_CASH;
let filledCount = 0;
let insAsset: AssetName | null = null;
let insFilledLine = -1;

const books: Record<AssetName, AssetBook> = {
  ETH: freshBook(),
  SOL: freshBook(),
  RAY: freshBook(),
};

// Total holdings E: cash plus the marked value of every open position, using
// each asset's latest known close. (A stale latest close for an asset whose
// line has not arrived yet this step is the latest close known — intended.)
function holdingsValue(): bigint {
  let total: bigint = cash;
  for (const name of ASSETS) {
    const book: AssetBook = books[name];
    if (book.held > 0n) {
      total += (book.held * book.latest) / SCALE;
    }
  }
  return total;
}

// Spend already committed to pending buys. A pending buy's spend counts as
// gone for every decision until it fills or is rejected, so a buy pending
// for one asset blocks buys for the other assets on the same step's lines.
function committedBuys(): bigint {
  let total = 0n;
  for (const name of ASSETS) {
    const order: PendingOrder | null = books[name].pending;
    if (order !== null && order.side === "buy") {
      total += order.amount;
    }
  }
  return total;
}

function anyHeld(): boolean {
  for (const name of ASSETS) {
    if (books[name].held > 0n) {
      return true;
    }
  }
  return false;
}

interface FactorParts {
  num: Record<AssetName, bigint>;
  den: Record<AssetName, bigint>;
  s: bigint;
  p: bigint;
}

// The 12-line returns and the common factor, or null until every asset has
// at least 13 closes. The mean of the three returns is s / (3 * p).
function factorParts(): FactorParts | null {
  for (const name of ASSETS) {
    if (books[name].closes.length < MIN_CLOSES) {
      return null;
    }
  }
  const num = {} as Record<AssetName, bigint>;
  const den = {} as Record<AssetName, bigint>;
  for (const name of ASSETS) {
    const hist: bigint[] = books[name].closes;
    const latestClose: bigint = hist[hist.length - 1];
    const oldClose: bigint = hist[hist.length - 1 - LOOKBACK];
    num[name] = latestClose - oldClose;
    den[name] = oldClose;
  }
  const p: bigint = den.ETH * den.SOL * den.RAY;
  const s: bigint =
    num.ETH * den.SOL * den.RAY +
    num.SOL * den.ETH * den.RAY +
    num.RAY * den.ETH * den.SOL;
  return { num, den, s, p };
}

// The leader: the asset with the largest 12-line return, compared exactly
// (num[X] * den[Y] > num[Y] * den[X]). Ties go to the earliest in ETH, SOL,
// RAY order (first maximum wins). Null when the factor is undefined.
function leaderAsset(parts: FactorParts): AssetName {
  let best: AssetName = "ETH";
  for (const name of ASSETS) {
    if (name === best) {
      continue;
    }
    if (parts.num[name] * parts.den[best] > parts.num[best] * parts.den[name]) {
      best = name;
    }
  }
  return best;
}

// Engine-exact sell quantity for a 100% sell: floor(E * 1e12 / latest),
// capped at the units actually held. The flooring in E can leave a dust
// remainder behind, which the dust rule closes on the next line.
function sellQty(name: AssetName): bigint {
  const book: AssetBook = books[name];
  if (book.latest <= 0n) {
    return book.held;
  }
  const e: bigint = holdingsValue();
  let q: bigint = (e * SCALE) / book.latest;
  if (q > book.held) {
    q = book.held;
  }
  return q;
}

function sendHold(): void {
  process.stdout.write(JSON.stringify({ action: "hold" }) + "\n");
}

function sendBuy(pct: number): void {
  process.stdout.write(JSON.stringify({ action: "buy", pct: pct }) + "\n");
}

function sendSell(pct: number): void {
  process.stdout.write(JSON.stringify({ action: "sell", pct: pct }) + "\n");
}

// Record a buy decision for asset `name` at close time `t`. The spend is
// floor(E * pct / 100). When `setPeak` is true the trailing-stop peak starts
// at the current close; a top-up keeps the existing peak.
function placeBuy(name: AssetName, t: number, pct: number, setPeak: boolean): void {
  const book: AssetBook = books[name];
  const e: bigint = holdingsValue();
  const spend: bigint = (e * BigInt(pct)) / 100n;
  book.pending = { side: "buy", amount: spend, t: t };
  if (setPeak) {
    book.peak = book.latest;
  }
  sendBuy(pct);
}

// Record a 100% sell decision for asset `name` at close time `t`.
function placeSell(name: AssetName, t: number): void {
  const book: AssetBook = books[name];
  book.pending = { side: "sell", amount: sellQty(name), t: t };
  sendSell(FULL_PCT);
}

// Process one candle line for asset `name` (close time `t`, open `open`,
// close `close`) and write exactly one decision line to stdout.
function decide(name: AssetName, t: number, open: bigint, close: bigint): void {
  const book: AssetBook = books[name];
  // Line ordinal for this asset, before the current close is appended.
  const k: number = book.closes.length;

  // --- §3 fill bookkeeping, before deciding on this line. ---
  // Orders fill at the open of the asset's next candle; the bot only learns
  // that open when the asset's own line arrives, so fills are processed
  // per-asset, on that asset's own line.
  const order: PendingOrder | null = book.pending;
  if (order !== null) {
    if (t === order.t + STEP_MS) {
      if (order.side === "buy") {
        const net: bigint = (order.amount * FEE_NUM) / FEE_DEN;
        const q: bigint = open > 0n ? (net * SCALE) / open : 0n;
        if (q === 0n) {
          // Fill rejected: nothing changes, cash and position untouched.
        } else {
          cash -= order.amount;
          book.held += q;
          filledCount += 1;
          if (insAsset === name && insFilledLine === -1) {
            insFilledLine = k;
          }
        }
      } else {
        const gross: bigint = (order.amount * open) / SCALE;
        const proceeds: bigint = (gross * FEE_NUM) / FEE_DEN;
        cash += proceeds;
        book.held -= order.amount;
        filledCount += 1;
        if (book.held > 0n) {
          book.dusty = true;
        }
      }
      book.pending = null;
    } else if (t > order.t + STEP_MS) {
      // No candle at the next step: the order was rejected, nothing changes.
      book.pending = null;
    }
    // Else: cannot happen with in-order lines; leave the order pending.
  }

  book.latest = close;
  book.closes.push(close);
  if (book.held > 0n && close > book.peak) {
    book.peak = close;
  }

  const parts: FactorParts | null = factorParts();
  const leader: AssetName | null = parts !== null ? leaderAsset(parts) : null;
  const factorHigh: boolean = parts !== null && 50n * parts.s > 3n * parts.p;
  const factorNegative: boolean = parts !== null && parts.s < 0n;

  // --- §5 decision rules, in order. ---

  // Rule 1: an order is still pending for this asset — hold.
  if (book.pending !== null) {
    sendHold();
    return;
  }

  // Rule 2: holding this asset.
  if (book.held > 0n) {
    // Rule 2a: dust rule — a previous sell left a rounding remainder.
    if (book.dusty) {
      book.dusty = false;
      if (insAsset === name) {
        insAsset = null;
      }
      placeSell(name, t);
      return;
    }

    // Rule 2b: insurance-position overrides (only for the insurance asset).
    if (insAsset === name) {
      if (factorHigh) {
        if (leader === name) {
          // Top up into a main position. The peak stays as it is.
          const e: bigint = holdingsValue();
          let pctBig: bigint = ((cash - committedBuys()) * 100n) / e;
          if (pctBig > 100n) {
            pctBig = 100n;
          }
          if (pctBig >= BigInt(MIN_PCT)) {
            insAsset = null;
            placeBuy(name, t, Number(pctBig), false);
            return;
          }
          // pct < 20: fall through to the trailing stop / factor checks.
        } else {
          // The leader moved elsewhere: free the cash for the leader.
          insAsset = null;
          placeSell(name, t);
          return;
        }
      } else if (insFilledLine >= 0 && k - insFilledLine >= INSURANCE_MAX_HOLD) {
        // Insurance max-hold reached.
        insAsset = null;
        placeSell(name, t);
        return;
      }
    }

    // Rule 2c: trailing stop — close more than 1.5% below the peak since entry.
    if (200n * close < 197n * book.peak) {
      if (insAsset === name) {
        insAsset = null;
      }
      placeSell(name, t);
      return;
    }

    // Rule 2d: the common factor turned negative.
    if (factorNegative) {
      if (insAsset === name) {
        insAsset = null;
      }
      placeSell(name, t);
      return;
    }

    // Rule 2e: hold the position.
    sendHold();
    return;
  }

  // Rules 3–4: not holding this asset. A buy is only possible while holding
  // nothing at all and with no buy committed anywhere; otherwise hold.
  if (!anyHeld() && committedBuys() === 0n) {
    // Rule 3: main entry — factor above +2% and this asset is the leader.
    if (factorHigh && leader === name) {
      const e: bigint = holdingsValue();
      let pctBig: bigint = ((cash - committedBuys()) * 100n) / e;
      if (pctBig > 100n) {
        pctBig = 100n;
      }
      if (pctBig >= BigInt(MIN_PCT)) {
        placeBuy(name, t, Number(pctBig), true);
        return;
      }
      // pct < 20: cannot trade below 20% of holdings — hold.
      sendHold();
      return;
    }

    // Rule 4: insurance trade — a single 20% buy of the leader as soon as
    // the factor is first positive. Fires at most once ever: after the
    // first fill, filledCount > 0 and it can never fire again.
    if (filledCount === 0 && parts !== null && parts.s > 0n && leader === name) {
      const e: bigint = holdingsValue();
      let pctBig: bigint = ((cash - committedBuys()) * 100n) / e;
      if (pctBig > BigInt(INSURANCE_PCT)) {
        pctBig = BigInt(INSURANCE_PCT);
      }
      if (pctBig >= BigInt(MIN_PCT)) {
        insAsset = name;
        insFilledLine = -1;
        placeBuy(name, t, Number(pctBig), true);
        return;
      }
    }
  }

  // Rule 5: otherwise hold.
  sendHold();
}

// Validate and dispatch one raw input line. Malformed lines still get a
// hold answer, and never touch the books.
function handleLine(line: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    sendHold();
    return;
  }
  try {
    if (typeof parsed !== "object" || parsed === null) {
      sendHold();
      return;
    }
    const msg = parsed as {
      asset?: unknown;
      t?: unknown;
      open?: unknown;
      close?: unknown;
    };
    if (msg.asset !== "ETH" && msg.asset !== "SOL" && msg.asset !== "RAY") {
      sendHold();
      return;
    }
    if (typeof msg.t !== "number" || !Number.isFinite(msg.t)) {
      sendHold();
      return;
    }
    if (
      typeof msg.open !== "string" ||
      typeof msg.close !== "string" ||
      !/^\d+$/.test(msg.open) ||
      !/^\d+$/.test(msg.close)
    ) {
      sendHold();
      return;
    }
    decide(msg.asset, msg.t, BigInt(msg.open), BigInt(msg.close));
  } catch {
    sendHold();
  }
}

// Read stdin line by line (split on "\n" only), answer every line, exit
// promptly at EOF. No other stdout output, ever.
let inputBuffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  inputBuffer += chunk;
  let idx: number = inputBuffer.indexOf("\n");
  while (idx !== -1) {
    const line: string = inputBuffer.slice(0, idx);
    inputBuffer = inputBuffer.slice(idx + 1);
    handleLine(line);
    idx = inputBuffer.indexOf("\n");
  }
});
process.stdin.on("end", () => {
  if (inputBuffer.length > 0) {
    handleLine(inputBuffer);
  }
  process.exit(0);
});
