// BTC Ledger bot: slow trend following on ETH, SOL and RAY quoted in BTC, sized for the score
// final BTC x (1 - worst drawdown). It trades rarely and only with a confirmed trend, because every
// fill pays 0.3% and every candle held in a falling asset deepens the drawdown the score multiplies by.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way, nothing else on either stream:
//   - In: one closed 15-minute candle per line, quoted in BTC:
//       {"asset":"ETH","t":<close, ms since the epoch>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit. Each step sends one line per
//     asset in the order ETH, SOL, RAY; an asset with no candle at a step gets no line then.
//   - Out: exactly one decision per input line, for that line's asset:
//       {"action":"hold"}  |  {"action":"buy","pct":N}  |  {"action":"sell","pct":N}   (N a whole number 20 to 100)
//     Any other answer counts as a hold. Read lines until end of input, then exit.
//
// The strategy (STRATEGY.md says the same in words):
//   - Per asset, two EMAs of the closes, fast 32 candles (8 h) and slow 160 candles (40 h), seeded at the
//     asset's first close; no signal until the asset has 80 candles.
//   - Uptrend: fast EMA above slow EMA by more than 0.15%. Downtrend: fast below slow by more than 0.15%.
//     The band is hysteresis: it keeps the near-tie whipsaws, which at a 0.3% fee are pure loss, untraded.
//   - In an uptrend the target holding is 33% of total holdings in that asset (so at most ~99% across the
//     three, in practice less: the trends rarely agree). If the position is under 90% of target, buy the
//     shortfall, but only when the shortfall is at least 20% of total holdings (the rules' minimum order)
//     and the tracked BTC balance covers it beside the buys still waiting to fill.
//   - In a downtrend, sell the whole position (pct 100 always closes it: the position is worth less than
//     total holdings). Between the bands, hold.
//   - Portfolio brake: the bot tracks its own equity at each step's close against its peak. If the
//     drawdown reaches 4.5% it sells everything, stays flat for 96 steps (24 h), then resumes with the
//     peak reset to the equity it resumes at. The score's drawdown is measured on exactly this curve, so
//     the brake caps the multiplier's damage in a falling market the slow trend signal exits too late.
//
// The bot keeps its own ledger in exact integers (BigInt), mirroring the replay: an order decided on an
// asset's line fills at the open of that asset's next candle (t + 15 minutes) with a 0.3% fee; if the
// asset's next line is later than that, the order was rejected and nothing changed. Fills are applied
// lazily, when the asset's next line arrives, before the decision on that line. Total holdings E at a
// decision are the tracked BTC balance (a waiting buy's BTC still counts, as in the replay) plus every
// position at its latest close. Everything is deterministic: no clock, no randomness, no float in the
// ledger (the EMAs are float64, the same operations in the same order on every run).
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts` with this directory at /bot.
// One file, no imports, erasable TypeScript only.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const FAST = 32;
const SLOW = 160;
const BAND = 0.0015;
const WEIGHT = 0.33;
const WARM = SLOW / 2;
const BRAKE_DD = 0.045;
const BRAKE_STEPS = 96;
const KF = 2 / (FAST + 1);
const KS = 2 / (SLOW + 1);
const HOLD_LINE = '{"action":"hold"}\n';

const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;
const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;

interface Pending {
  side: 'buy' | 'sell';
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  /** The close time of the candle the order was decided on. */
  t: number;
}

interface AssetState {
  qty: bigint;
  latest: bigint;
  emaFast: number;
  emaSlow: number;
  seen: number;
  pending: Pending | null;
}

let btc = PBTC;
const states = new Map<string, AssetState>();

function stateOf(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { qty: 0n, latest: 0n, emaFast: 0, emaSlow: 0, seen: 0, pending: null };
    states.set(asset, s);
  }
  return s;
}

/** Total holdings as the replay counts them at a decision: BTC plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const s of states.values()) if (s.qty > 0n) e += value(s.qty, s.latest);
  return e;
}

// The drawdown brake's view of the equity curve: the tracked equity at each step's close and its peak.
// A step's close is observed when the first line of the next step arrives, so the record lags one step
// behind the replay's curve; the brake's margin makes that harmless.
let lastT = -1;
let stepIndex = -1;
let peakEquity = PBTC;
let lastStepEquity = PBTC;
let flatUntilStep = -1;
let brakeOn = false;

function noteStep(t: number): void {
  if (t === lastT) return;
  if (lastT >= 0) {
    lastStepEquity = equity();
    if (lastStepEquity > peakEquity) peakEquity = lastStepEquity;
  }
  lastT = t;
  stepIndex += 1;
  if (brakeOn && stepIndex > flatUntilStep) {
    // The flat period is over: resume, measuring future drawdown from the equity resumed at.
    brakeOn = false;
    peakEquity = lastStepEquity;
  }
}

/** Apply the fill of the order decided on this asset's previous line, at this candle's open. */
function applyFill(s: AssetState, pending: Pending, open: bigint): void {
  if (pending.side === 'buy') {
    const q = (afterFee(pending.amount) * PBTC) / open;
    if (q > 0n) {
      btc -= pending.amount;
      s.qty += q;
    }
  } else {
    btc += afterFee(value(pending.amount, open));
    s.qty -= pending.amount;
  }
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD_LINE;
  }
  if (c === null || typeof c !== 'object') return HOLD_LINE;
  const { asset, t, open, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) || typeof open !== 'string' || typeof close !== 'string') return HOLD_LINE;
  if (!/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD_LINE;
  const s = stateOf(asset);
  const openP = BigInt(open);
  const closeP = BigInt(close);
  if (openP <= 0n || closeP <= 0n) return HOLD_LINE;

  // The order decided on this asset's last line filled at this candle's open only if this is the very
  // next step; a later line means the asset had no candle at the next step and the order was rejected.
  if (s.pending !== null) {
    if ((t as number) === s.pending.t + STEP_MS) applyFill(s, s.pending, openP);
    s.pending = null;
  }
  s.latest = closeP;

  const x = Number(closeP) / 1e12;
  if (s.seen === 0) {
    s.emaFast = x;
    s.emaSlow = x;
  } else {
    s.emaFast += KF * (x - s.emaFast);
    s.emaSlow += KS * (x - s.emaSlow);
  }
  s.seen += 1;

  noteStep(t as number);
  if (!brakeOn && 1 - Number(lastStepEquity) / Number(peakEquity) >= BRAKE_DD) {
    brakeOn = true;
    flatUntilStep = stepIndex + BRAKE_STEPS;
  }
  if (brakeOn) {
    if (s.qty > 0n) {
      s.pending = { side: 'sell', amount: s.qty, t: t as number };
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD_LINE;
  }

  if (s.seen < WARM) return HOLD_LINE;
  const up = s.emaFast > s.emaSlow * (1 + BAND);
  const down = s.emaFast < s.emaSlow * (1 - BAND);

  if (down && s.qty > 0n) {
    s.pending = { side: 'sell', amount: s.qty, t: t as number };
    return '{"action":"sell","pct":100}\n';
  }
  if (up) {
    const e = equity();
    const target = BigInt(Math.trunc(WEIGHT * Number(e)));
    const posVal = s.qty > 0n ? value(s.qty, closeP) : 0n;
    if (Number(posVal) < Number(target) * 0.9) {
      const need = target - posVal;
      const pct = (need * 100n) / e;
      if (pct >= 20n) {
        const p = pct > 100n ? 100 : Number(pct);
        const spend = (e * BigInt(p)) / 100n;
        let waiting = 0n;
        for (const o of states.values()) if (o.pending !== null && o.pending.side === 'buy') waiting += o.pending.amount;
        if (spend <= btc - waiting) {
          s.pending = { side: 'buy', amount: spend, t: t as number };
          return `{"action":"buy","pct":${p}}\n`;
        }
      }
    }
  }
  return HOLD_LINE;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its line (the replay
 * never sends one), an empty line is a line, and a last line with no newline is yielded too. Each line is
 * answered before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  const answer = decide(line);
  if (!process.stdout.write(answer)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
