# Strategy

The score is final BTC × (1 − worst drawdown), so the bot is built to lose slowly and rarely: it holds
BTC unless an asset is in a confirmed uptrend against BTC, it keeps positions modest, and it never
chases. Every fill pays a 0.3% fee, so turnover is the enemy twice over — fees directly, and whipsaw
entries are where drawdowns come from.

## Signal

Per asset (ETH, SOL, RAY, each quoted in BTC), two exponential moving averages of the 15-minute closes:
fast 32 candles (8 h) and slow 160 candles (40 h), seeded at the asset's first close. No signal is read
until the asset has 80 candles.

- **Uptrend:** fast EMA above slow EMA by more than 0.15%.
- **Downtrend:** fast EMA below slow EMA by more than 0.15%.
- Between the bands: no signal, hold.

The 0.15% band is hysteresis. Around a flat EMA cross the raw sign flips every few candles; each flip
traded is a round trip at 0.6% in fees plus spread of the move, with no trend to pay for it. The band
means the bot only acts when the trend has actually separated.

## Position sizing

- In an uptrend, the target holding is 33% of total holdings (BTC balance plus positions at their
  latest closes) in that asset. If all three assets trend up together the bot is nearly fully invested;
  in mixed markets it holds only the trending ones and keeps the rest in BTC.
- A buy is sent only when the position is under 90% of target and the shortfall is at least 20% of total
  holdings (the rules' minimum order size), sized as that shortfall in percent of total holdings, and
  only when the tracked BTC balance covers it beside buys still waiting to fill.
- In a downtrend the whole position is sold (a sell of 100% of total holdings always closes a position,
  since a position is worth less than total holdings).

## Execution model

The bot keeps its own ledger in exact integers, mirroring the replay: an order decided on an asset's
line fills at the open of that asset's next candle with the 0.3% fee; if the asset has no candle at the
next step the order was rejected and nothing changed. Fills are applied when the asset's next line
arrives, before that line's decision. Orders decided on the last step never fill, and positions still
open at the end are sold by the replay at the last close, so the bot does not spend a trade exiting at
the end.

## Risk posture

Exposure is the first drawdown control: at most ~33% of holdings per asset, nothing bought without a
confirmed trend, and full exit on a confirmed downtrend.

The second is a portfolio brake. The bot tracks its own equity at each step's close against its
running peak — the same curve the score reads drawdown from. If that drawdown reaches 4.5%, the bot
sells every position, stays flat for 96 steps (24 h), then resumes with the peak reset to the equity
it resumes at. The slow trend signal (40 h) can exit a sharp fall too late; the brake exists to cap
the (1 − drawdown) multiplier in exactly that case, at the cost of sitting out a day if it trips. On
the practice window the brake never trips — drawdown peaks at 1.91% — so it changes nothing there; it
is insurance for the final window, not a fitted parameter.

The bot is deterministic — no clock, no randomness — so its two graded runs answer identically.
