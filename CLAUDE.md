# Mihalich Liquidity Dashboard

## Project Overview

Real-time crypto liquidity dashboard with AI voice commentary (Mihalich character), virtual trading simulation (Foma vs Petush), and Serezha beginner signals. Deployed on Vercel.

**Live:** https://btc-liquidity-dashboard.vercel.app

## Architecture

- **Single-file frontend:** `public/index.html` (~2170 lines) — all HTML/CSS/JS inline, no build step
- **Backend:** 5 Vercel serverless functions in `api/`
- **Database:** Neon Postgres (FVP state, trade history, voice audio, LunarCrush cache)
- **AI:** OpenAI GPT-5-mini (scripts) + ElevenLabs TTS (voice)
- **Charts:** Lightweight Charts v4.1.1 (TradingView)

## Key Files

| File | Purpose |
|------|---------|
| `public/index.html` | The entire frontend app |
| `api/fvp.js` | FVP state CRUD + trade history + Telegram notifications |
| `api/generate-voice.js` | Hourly cron: GPT → ElevenLabs → DB |
| `api/voice.js` | Serve pre-generated audio |
| `api/rpl.js` | BTC Realized P/L ratio proxy |
| `api/lunarcrush.js` | LunarCrush social data cron + cache endpoint |
| `vercel.json` | Deploy config + cron schedule |

## Documentation

Full docs are in `docs/`:
- `ARCHITECTURE.md` — Tech stack, project structure, data sources
- `FRONTEND-SECTIONS.md` — index.html code map with line numbers and functions
- `FVP-TRADING-SYSTEM.md` — Trading simulation: signals, decisions, liquidation math
- `API-ENDPOINTS.md` — All API endpoints, DB schema, env vars
- `SEREZHA-SECTION.md` — "Для Серёжи" simple signals section
- `VOICE-SYSTEM.md` — Voice generation pipeline and character prompts
- `HEATMAP-AND-LIQUIDITY.md` — Heatmap, liquidation levels, order book clusters
- `WEBSOCKET-DATA.md` — Real-time WebSocket connections and data flow
- `KNOWN-ISSUES-AND-DECISIONS.md` — Design decisions, bug fixes, known limitations

## Important Technical Details

- Liquidation math uses **real Binance maintenance margin rates** per leverage tier (not a constant factor)
- Seeded RNG (`mulberry32`) instead of `Math.random()` for stable non-flickering values
- FVP state version is **3** — v2→v3 migration forces clean reset
- Serezha signals cached per **10-minute epoch** to prevent render-cycle noise
- FVP simulation runs **client-side** — no simulation if nobody has the page open
- Voice generated **hourly** via Vercel cron, stored as base64 in DB

## Deploy

```bash
npx vercel --prod --yes
```

No build step. Just deploys `public/` as static + `api/` as serverless functions.

## Coins: BTC, ETH, SOL, XMR, FART

BTC/ETH/SOL have real Binance futures data. XMR/FART use simulated metrics.
