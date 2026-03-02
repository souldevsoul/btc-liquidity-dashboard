# LunarCrush Integration Design

## Overview

Integrate LunarCrush API v4 social intelligence into the Mihalich Liquidity Dashboard. Adds real social sentiment, Galaxy Score, social dominance, engagement metrics, top social posts, and AI-generated market summaries for all 5 coins (BTC, ETH, SOL, XMR, FART). Replaces simulated sentiment data with real data. Enhances FVP trading signals, Serezha signals, and Mihalich voice commentary with social intelligence.

## Architecture

Server-side caching via Vercel cron + API endpoint:

```
Every 10 min: Vercel cron -> api/lunarcrush.js -> LunarCrush REST API -> Neon DB (lunarcrush_cache)
Frontend:     page load + every 10 min -> GET /api/lunarcrush -> cached JSON from DB
```

Rate limit budget: 5 coins x 6 polls/hr = 30 req/hr = 720/day (well under 2,000/day limit).

## New DB Table: lunarcrush_cache

| Column | Type | Description |
|--------|------|-------------|
| coin_key | text (PK) | 'btc', 'eth', 'sol', 'xmr', 'fart' |
| data | jsonb | Extracted topic data (see Data Shape below) |
| updated_at | timestamp | Last fetch time |

### Data Shape (per coin)

```json
{
  "galaxy_score": 56.7,
  "alt_rank": 59,
  "sentiment": 84,
  "social_dominance": 23.9,
  "interactions": 194714354,
  "posts_active": 330241,
  "contributors_active": 71091,
  "percent_change_24h": 4.62,
  "percent_change_7d": 7.42,
  "market_cap": 1379312069734,
  "volume_24h": 57293684868,
  "ai_summary": "Bitcoin sees renewed bullish momentum...",
  "themes_supportive": [{"theme": "Institutional Adoption", "pct": 35}],
  "themes_critical": [{"theme": "Regulatory Uncertainty", "pct": 15}],
  "top_posts": [
    {
      "text": "CZ revealed he sold his apartment...",
      "platform": "x",
      "creator": "Vivek4real_",
      "followers": 250500,
      "engagements": 175800,
      "url": "https://x.com/Vivek4real_/status/..."
    }
  ],
  "network_breakdown": {
    "x": 131000000,
    "youtube": 37500000,
    "tiktok": 14600000,
    "reddit": 380000,
    "instagram": 8700000
  }
}
```

## New Files

### api/lunarcrush.js

Dual-purpose serverless function:

**As cron (POST/GET with cron header):**
1. For each coin in [btc, eth, sol, xmr, fart], map to LunarCrush topic name
2. Fetch `https://lunarcrush.com/api4/public/topic/{topic}/v1` with Bearer auth
3. Extract relevant fields into the data shape above
4. UPSERT into `lunarcrush_cache` table
5. Stagger requests (1 per second) to stay within 10 req/min

**As GET endpoint (frontend):**
1. SELECT all rows from `lunarcrush_cache`
2. Return JSON: `{ btc: {...}, eth: {...}, sol: {...}, xmr: {...}, fart: {...}, updated_at: "..." }`

### vercel.json changes

```json
{
  "functions": {
    "api/lunarcrush.js": { "maxDuration": 60 }
  },
  "crons": [
    { "path": "/api/lunarcrush", "schedule": "*/10 * * * *" }
  ]
}
```

### Environment variable

`LUNARCRUSH_API_KEY` - added to Vercel dashboard.

## Frontend Changes (public/index.html)

### 1. Social Pulse Section

New section between metrics cards (line ~368) and price chart (line ~370):

```html
<div class="section-hdr">
  <span class="section-title">Social Pulse</span>
  <span class="lc-updated" id="lc-time"></span>
</div>
<div class="metrics" id="social-metrics"></div>
```

6 metric cards in same grid style as existing Market Metrics:
- **Galaxy Score** (0-100, composite health) - color: cyan/green/red based on value
- **Sentiment** (0-100%, crowd mood) - color: green for high, red for low
- **Social Dominance** (% of all crypto social) - color: purple gradient
- **Engagements** (24h total) - with formatted number (194.7M)
- **Mentions** (24h post count) - with formatted number (330K)
- **Creators** (24h unique accounts) - with formatted number (71K)

Uses existing `buildMC()` function for consistency.

### 2. Top Social Posts Panel

Collapsible card below Social Pulse:

```html
<div class="card mb12" id="social-posts-card">
  <div class="card-t"><span class="dot p"></span>Top Social Posts<span class="lc-toggle">...</span></div>
  <div id="social-posts"></div>
</div>
```

Shows top 5 posts for selected coin:
- Text snippet (first 140 chars)
- Platform icon (X/Reddit/YouTube/TikTok/Instagram)
- Creator name + follower count
- Engagement count
- Clickable link to original post

### 3. Enhanced Market Sentiment Metric

In `renderMetrics()`: when LunarCrush data is available, use real `sentiment` value instead of Fear & Greed Index alone. Show F&G as subtitle, LC sentiment as primary value. Falls back to F&G-only when LC data is stale (>30 min).

### 4. Enhanced Serezha Signals

In `serezhaAnalyze()`: use `window.LC[ck].sentiment` as the sentiment input instead of the simulated value derived from F&G + seeded RNG. Especially impactful for XMR and FART which currently use pure simulation.

### 5. Enhanced FVP Trading Signals

Add 3 new signal types to `SIGNAL_NAMES` and the signal evaluation logic:

| Signal | Key | Direction | Condition |
|--------|-----|-----------|-----------|
| Sentiment divergence | `lc_sent_div` | Bullish if sentiment high + price dropping, bearish if sentiment low + price rising | sentiment > 70 + price_change_24h < -3%, or sentiment < 30 + price_change_24h > 3% |
| Social volume spike | `lc_social_spike` | Confirms trend direction | engagements > 2x typical daily average |
| Galaxy Score collapse | `lc_galaxy_drop` | Bearish signal | galaxy_score < 30 |

### 6. Enhanced Voice Commentary

In `generate-voice.js` `buildDataSummary()`: add LunarCrush section to the data summary sent to GPT:

```
=== SOCIAL INTELLIGENCE (LunarCrush) ===
BTC: Sentiment 84%, Galaxy Score 56.7, Social Dominance 23.9%, 194.7M engagements
  Top post: "CZ revealed he sold his apartment..." (175K engagements)
  Bullish themes: Institutional Adoption (35%), ETF Inflows (25%)
  Bearish themes: Regulatory Uncertainty (15%)
ETH: Sentiment 88%, Galaxy Score 65.4, ...
...
```

Mihalich can now reference what Twitter is saying, roast based on social sentiment, and comment on viral posts.

## CSS

Social Pulse section uses the same `.metrics` grid (7-column) and `.mc` card styles as Market Metrics. New styles needed only for:
- `.social-post` — post card in the feed (dark card, platform icon, truncated text)
- `.platform-icon` — small colored circle with platform initial (X=blue, R=orange, Y=red, T=black, I=purple)
- `.lc-updated` — timestamp badge showing last update time

## Data Flow Summary

```
Vercel Cron (*/10 * * * *):
  api/lunarcrush.js (cron mode)
    -> for each [bitcoin, ethereum, solana, monero, fartcoin]:
       -> GET lunarcrush.com/api4/public/topic/{name}/v1
       -> extract fields
       -> UPSERT lunarcrush_cache
    -> return 200

Frontend (page load + setInterval 600000ms):
  fetch('/api/lunarcrush')
    -> returns { btc: {...}, eth: {...}, ... }
    -> window.LC = response
    -> renderSocial()       // draws Social Pulse + Posts
    -> renderMetrics()      // uses LC sentiment
    -> renderSerezha()      // uses LC sentiment
    -> FVP signal eval      // checks LC signals

Voice Cron (0 * * * *):
  api/generate-voice.js
    -> fetch('/api/lunarcrush') or direct DB read
    -> include LC data in GPT prompt
    -> richer Mihalich commentary
```
