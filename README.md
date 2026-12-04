# btc-ledger-bot

A BTC Ledger bot for the make.fun bounty **Trade 14 Assets, Keep the Most
BTC**. It starts with 1 BTC and trades ETH, SOL and RAY against BTC on
15-minute candles.

The three ratios share one common factor plus noise, and no asset predicts any
other by more than ~0.1%/step — far below the 0.6% round-trip fee. So the bot
never trades chop: it sits in cash until the average 12-step return across all
three assets exceeds +2% (a confirmed common uptrend), then goes all-in on the
single strongest asset, exiting on a 1.5% trailing stop or when the factor
turns negative. One small 20% insurance trade (first positive factor) keeps the
entry prize-eligible on a flat window. See [STRATEGY.md](STRATEGY.md) for the
exact rules.

Practice window (kit `grade-local`, `--driver process`): score **1.0599**,
final BTC **1.0809**, worst drawdown **1.9462%**, **8 filled trades**,
0 rejected.

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/JakeSullyID/btc-ledger-bot/rank.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/JakeSullyID/btc-ledger-bot/reward.svg)](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Bounty: https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4
