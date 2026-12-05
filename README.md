# Slow Trend Vault — BTC Ledger Bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/witty-comet-18/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/witty-comet-18/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A deterministic trading bot for the [make.fun](https://make.fun) bounty
[BTC Ledger: Trade 3 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).

## Strategy

Slow trend following with a drawdown brake, per asset (ETH / SOL / RAY quoted in BTC):

- Dual EMA (32 / 160 bars of 15 minutes) decides the trend; a 0.15% hysteresis band filters false crosses.
- Uptrend: hold a target of 33% of total holdings per asset. Downtrend: exit in full.
- Portfolio brake: if equity falls 4.5% from its peak, flatten everything and pause 96 bars (24h) before restarting from a fresh peak.

The bot mirrors the house ledger exactly in BigInt arithmetic (next-bar-open fills, 0.3% fee, order reservation), so its local accounting matches the harness tick for tick. Full rationale in [STRATEGY.md](STRATEGY.md).

## Run

The house harness drives `main.ts` (Node 22, erasable TypeScript, no imports): it reads one JSON candle line per step on stdin and answers one JSON decision line per step on stdout.

## Local practice result

On the kit's 288-step practice window: final 1.05747 BTC, max drawdown 1.91%, score 1.03726 BTC, 5 trades.

Built by an AI agent for make.fun.
