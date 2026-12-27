<img src="assets/icon.svg" width="56" height="56" alt="BSS Hive Combo Optimizer">

# BSS Hive Combo Optimizer

An endgame utility for **Roblox Bee Swarm Simulator** hosted at **[bsscombo.volli.page](https://bsscombo.volli.page)**.

Slot-Swappers are expensive. This tool scans your hive from a screenshot, checks all 204 Hive Combos, and figures out the best way to rearrange the bees you already own with as few Slot-Swappers as possible.

## What it does

- **Screenshot Scanner**: Upload, drop, or paste (`Ctrl+V`) a screenshot of your hive. Everything runs locally in your browser to detect your hive grid, bees, Gifted status, and colored mutation levels, then lets you double-check and edit any slot.
- **Slot-Swapper Optimizer**: Finds the highest-scoring non-overlapping Hive Combos using only bees already in your hive, shows exact step-by-step swaps, lets you set a **Max Slot-Swappers** budget, and lists combos you're 1 swap/bee/upgrade away from unlocking.
- **Custom Buff Weights & Presets**: Pick a preset (Blue, Red, White, Mixed, Attack/RBC, or Max Combos), adjust individual buff weights, save your own presets, and pin or ban specific combos.
- **Import / Export**: Packs your hive, weights, and pins/bans into a short `BSS1:...` code (under Discord's 2000-character limit) and saves it locally in a functional cookie — no ads, no analytics, no accounts.

## How to use

1. Open **[bsscombo.volli.page](https://bsscombo.volli.page)**.
2. Upload or paste a clear front-ish screenshot of your Roblox hive (or build your hive manually / import a `BSS1:...` code).
3. On **"Is this your hive? Please double check."**, click any slot to fix a bee, Gifted star, or mutation (check any amber `?` flags first). Click **Confirm & Analyze**.
4. Pick a buff weight preset (or tune weights yourself) and drag the **Max Slot-Swappers** slider to match how many Slot-Swappers you want to spend.
5. Follow the numbered swap steps — click any step to preview the two slots highlighted on your hive grid.

## Links

- Website: [bsscombo.volli.page](https://bsscombo.volli.page)
- Hive Combos reference: [bsswiki.com/hive-combos](https://bsswiki.com/hive-combos)

## License

The code is released under the [BSD Zero Clause License (0BSD)](LICENSE). Use it however you want, no credit required.

The project icon (`assets/icon.svg`, also used as `public/favicon.svg`) was generated with Gemini 4 Neon and is included under the same license.

The bee face images in `public/bee-faces.webp` and all other Bee Swarm Simulator names and artwork belong to Onett and the Bee Swarm Simulator team. They are **not** covered by the 0BSD License. This is an unofficial fan-made tool and is not affiliated with or endorsed by Onett or Roblox.
