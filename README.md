# Undervisited Radar

Ranks the small Roblox games in a snapshot that are most likely to pass
100,000 total visits within the 30 days after it.

## Run

`main.ts` (Node 22, no dependencies) reads every `*.in` file in
`MAKEFUN_INPUT_DIR` (default `/input`) and writes a matching `<id>.out` in
`MAKEFUN_OUTPUT_DIR` (default `/output`), each holding `{"ranked":[...]}` with
at most 10 game ids. The output directory is created if needed and never
deleted.

## Model

1. **Week regime from platform drift.** For every game, total daily visits in
   the second half of its 14-day window are divided by the first half; the
   median ratio across the snapshot classifies the week. Below 0.94 the week
   is treated as a no-breakout week and the answer is an empty list. Below
   1.04 it is quiet (3 picks), below 1.17 normal (6 picks), otherwise viral
   (10 picks). The pick count matters because the DCG-style score divides by
   a denominator that grows with the number of picks.
2. **Per-game projection.** A least-squares slope is fitted to the log of the
   nonzero daily counts, capped at +13% per day and shrunk toward flat when
   fewer than 7 days of history back it. Compounding the mean of the last
   three days at that rate for 30 days gives a projected visit total, scored
   as a ratio against the visits still needed to reach 100,000.
3. **Discounts.** The ratio is discounted for a spike shape (one day holding a
   large share of the last week's visits), for a large single-day jump, for
   weak staying power (favorites per visit and average session length), and
   for games older than 70 days.

Only games under 25,000 visits are eligible. Ties break on game id, so two
runs over the same snapshot produce byte-identical output.
