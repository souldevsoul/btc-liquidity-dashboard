# API Endpoints (Vercel Serverless Functions)

All functions are in `/api/` and deployed as Vercel serverless functions.

## Environment Variables (set in Vercel dashboard)

| Variable | Used by | Purpose |
|----------|---------|---------|
| `DATABASE_URL` | fvp.js, generate-voice.js, voice.js | Neon Postgres connection string |
| `OPENAI_API_KEY` | generate-voice.js | OpenAI API key (GPT-5-mini) |
| `ELEVENLABS_API_KEY` | generate-voice.js | ElevenLabs TTS API key |
| `TELEGRAM_BOT_TOKEN` | fvp.js | Telegram bot for trade notifications |
| `TELEGRAM_CHAT_ID` | fvp.js | Telegram chat/channel ID |

---

## `GET/PUT/DELETE /api/fvp`

FVP state management + trade history.

### GET
Returns current FVP state (JSON) or `null` if no state exists.

### PUT
```json
{
  "state": { ... FVP state object ... },
  "newTrades": [
    {
      "traderKey": "foma",
      "coin": "btc",
      "direction": "long",
      "leverage": 43,
      "entryPrice": 68500,
      "exitPrice": 69200,
      "size": 15000,
      "pnl": 1500,
      "pnlPct": 10.0,
      "exitReason": "tp",
      "openedAt": "2026-03-02T10:00:00Z",
      "closedAt": "2026-03-02T10:50:00Z",
      "signals": ["fg_fear", "liq_bull"]
    }
  ]
}
```
- Upserts state into `fvp_state` table (id=1)
- Inserts each trade into `trade_history` table
- Sends Telegram notifications for closed trades
- Detects newly opened positions and notifies Telegram

### DELETE
Wipes `fvp_state` and `trade_history` tables (full reset).

---

## `GET /api/voice?key=both`

Serves pre-generated audio as binary `audio/mpeg`.

### Query params
- `key` — one of: `both`, `foma`, `petush`, `foma_strategy`, `petush_strategy`, `serezha`
- `meta=true` — returns JSON with timestamps for all keys instead of audio

### Headers returned
- `Content-Type: audio/mpeg`
- `X-Generated-At: <ISO timestamp>`
- `Cache-Control: public, max-age=300`

---

## `GET /api/generate-voice`

**Cron job** — runs every hour via Vercel cron (`0 * * * *`). Max duration: 300s.

### Flow
1. Fetches FVP state from DB
2. Fetches live prices from Binance + CoinGecko
3. Builds data summary text with all trader stats, positions, trade history
4. Generates 6 GPT scripts (each with unique Mihalich persona prompt)
5. Converts all 6 to audio via ElevenLabs TTS
6. Stores audio (base64) + scripts in `voice_audio` table

### Voice keys
| Key | Content | Duration |
|-----|---------|----------|
| `both` | Full commentary on both traders | 60-90s |
| `foma` | Foma-only roast | 30-45s |
| `petush` | Petush-only roast | 30-45s |
| `foma_strategy` | Explain Foma's trading strategy | 45-60s |
| `petush_strategy` | Explain Petush's trading strategy | 45-60s |
| `serezha` | Simple advice for Serezha (all coins) | 60-90s |

### TTS Config
- Voice ID: `ogi2DyUAKJb7CEdqqvlU` (Stanislav)
- Model: `eleven_multilingual_v2`
- Settings: stability 0.4, similarity 0.8, style 0.6, speaker boost on

---

## `GET /api/rpl`

BTC Realized Profit/Loss Ratio approximation.

- Fetches 120 days of daily BTC prices from CoinGecko (free, no key)
- Computes daily returns, then RPL = rolling 7-day profit sum / loss sum
- Returns last 90 data points with 30-day and 90-day SMAs
- Cached for 1 hour server-side

### Response
```json
{
  "data": [
    { "date": "2026-01-01", "price": 68000, "rpl": 1.23, "sma30": 1.15, "sma90": 1.08 }
  ],
  "generated_at": "2026-03-02T12:00:00Z"
}
```

---

## Database Tables (Neon Postgres)

### `fvp_state`
| Column | Type | Description |
|--------|------|-------------|
| id | int (PK) | Always 1 (singleton) |
| state | jsonb | Full FVP state object |
| updated_at | timestamp | Last update |

### `trade_history`
| Column | Type | Description |
|--------|------|-------------|
| trader_key | text | 'foma' or 'petush' |
| coin_key | text | 'btc', 'eth', etc. |
| direction | text | 'long' or 'short' |
| leverage | int | e.g. 43 |
| entry_price | float | |
| exit_price | float | |
| size | float | Position size in USD |
| pnl | float | Profit/loss in USD |
| pnl_pct | float | Profit/loss percentage |
| exit_reason | text | 'tp', 'sl', or 'liq' |
| opened_at | timestamp | |
| closed_at | timestamp | |
| signals | text[] | Array of signal types |

### `voice_audio`
| Column | Type | Description |
|--------|------|-------------|
| key | text (PK) | 'both', 'foma', etc. |
| audio_base64 | text | Base64-encoded MP3 |
| script | text | Generated Russian text |
| generated_at | timestamp | |

---

## `GET /api/lunarcrush`

LunarCrush social data cache. Dual-purpose: cron fetches data, GET serves cached.

### GET (frontend)
Returns cached social metrics for all 5 coins.

```json
{
  "coins": {
    "btc": {
      "galaxy_score": 56.7,
      "alt_rank": 59,
      "sentiment": 84,
      "social_dominance": 23.9,
      "interactions": 194714354,
      "posts_active": 330241,
      "contributors_active": 71091,
      "percent_change_24h": 4.62,
      "percent_change_7d": 7.42,
      "price": 68976,
      "top_posts": [{"text": "...", "platform": "x", "creator": "...", "followers": 250500, "engagements": 175800, "url": "..."}]
    }
  },
  "updated_at": "2026-03-02T12:00:00Z"
}
```

### Cron (every 10 min)
Triggered by Vercel cron (`*/10 * * * *`). Fetches from LunarCrush API v4 for each coin, staggered 1.5s apart. Stores in `lunarcrush_cache` table.

### `lunarcrush_cache`
| Column | Type | Description |
|--------|------|-------------|
| coin_key | text (PK) | 'btc', 'eth', 'sol', 'xmr', 'fart' |
| data | jsonb | Social metrics JSON |
| updated_at | timestamp | Last fetch time |

### Environment Variable
| Variable | Used by | Purpose |
|----------|---------|---------|
| `LUNARCRUSH_API_KEY` | lunarcrush.js | LunarCrush API v4 bearer token (Discover tier, 10 req/min, 2000/day) |
