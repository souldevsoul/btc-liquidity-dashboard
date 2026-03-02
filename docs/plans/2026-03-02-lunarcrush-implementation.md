# LunarCrush Integration Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Integrate LunarCrush API v4 social intelligence into the Mihalich Liquidity Dashboard — server-side caching, Social Pulse UI, enhanced FVP/Serezha signals, enriched voice commentary.

**Architecture:** New Vercel cron (every 10 min) fetches LunarCrush data for 5 coins, caches in Neon Postgres. Frontend polls cached data, renders Social Pulse section, enhances existing metrics/signals/voice with real social data.

**Tech Stack:** Neon Postgres, Vercel serverless functions, LunarCrush API v4 REST, vanilla JS (no build step)

---

### Task 1: Create DB table and api/lunarcrush.js backend

**Files:**
- Create: `api/lunarcrush.js`
- Modify: `vercel.json`

**What to build:**

A dual-purpose serverless function:
- **Cron mode** (triggered by Vercel cron or `?cron=1`): For each coin [btc, eth, sol, xmr, fart], fetch `https://lunarcrush.com/api4/public/topic/{topic}/v1` with Bearer auth, extract social metrics (galaxy_score, alt_rank, sentiment, social_dominance, interactions, posts_active, contributors_active, percent_change_24h/7d, market_cap, volume_24h, price, top_posts, ai_summary, network_breakdown), UPSERT into `lunarcrush_cache` table. Stagger requests 1.5s apart. Auto-create table if not exists.
- **GET mode** (frontend): SELECT all from `lunarcrush_cache`, return as `{ coins: { btc: {...}, ... }, updated_at: "..." }`.

Coin mapping: `{btc:'bitcoin', eth:'ethereum', sol:'solana', xmr:'monero', fart:'fartcoin'}`

DB table: `lunarcrush_cache` with columns: `coin_key TEXT PRIMARY KEY`, `data JSONB`, `updated_at TIMESTAMPTZ DEFAULT NOW()`

Env var: `LUNARCRUSH_API_KEY` (Bearer token)

LunarCrush API v4 returns structured JSON in `data` field. Extract fields directly. The response fields map: `data.galaxy_score`, `data.alt_rank`, `data.sentiment`, `data.social_dominance`, `data.interactions`, `data.posts_active`, `data.contributors_active`, `data.percent_change_24h`, `data.percent_change_7d`, `data.market_cap`, `data.volume_24h`, `data.close` (price). For top_posts: the response may include a posts array — extract first 5 with text, platform, creator, followers, engagements, url. If structured fields not available, fall back to parsing the markdown text response.

**vercel.json update:** Add `"api/lunarcrush.js": {"maxDuration": 60}` to functions. Add `{"path": "/api/lunarcrush", "schedule": "*/10 * * * *"}` to crons array.

**Commit message:** `feat: add LunarCrush API caching backend`

---

### Task 2: Add Social Pulse CSS and HTML skeleton

**Files:**
- Modify: `public/index.html`

**CSS additions** (inside `<style>` block, after `.serezha-section` styles around line 330):

```css
/* SOCIAL PULSE */
.social-post{display:flex;gap:10px;padding:8px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--border);margin-bottom:6px;align-items:flex-start;transition:border-color .2s}
.social-post:hover{border-color:var(--pink)}
.social-post a{color:var(--pink);text-decoration:none;font-size:10px;white-space:nowrap}
.social-post a:hover{text-decoration:underline}
.sp-platform{width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;color:#fff;flex-shrink:0}
.sp-platform.x{background:#1da1f2}.sp-platform.reddit{background:#ff4500}.sp-platform.youtube{background:#ff0000}.sp-platform.tiktok{background:#010101;border:1px solid #333}.sp-platform.instagram{background:linear-gradient(45deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888)}
.sp-body{flex:1;min-width:0}
.sp-text{font-size:11px;color:var(--t2);line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sp-meta{display:flex;gap:8px;margin-top:3px;font-size:9px;color:var(--t3);font-family:'JetBrains Mono',monospace}
.sp-eng{color:var(--pink);font-weight:600}
.lc-time{font-size:9px;color:var(--t3);font-family:'JetBrains Mono',monospace;margin-left:auto}
#social-posts-card .card-t{cursor:pointer}
.sp-toggle{margin-left:auto;font-size:11px;color:var(--t3);transition:transform .2s;display:inline-block}
.sp-toggle.open{transform:rotate(180deg)}
```

**HTML insertion** — between `<div class="metrics" id="metrics"></div>` (line 368) and `<!-- CHART -->` (line 370), add:

```html
<!-- SOCIAL PULSE (LunarCrush) -->
<div class="section-hdr"><span class="section-title">Social Pulse</span><span class="lc-time" id="lc-time"></span></div>
<div class="metrics" id="social-metrics"></div>
<div class="card mb12" id="social-posts-card" style="display:none">
  <div class="card-t" onclick="toggleSocialPosts()"><span class="dot p"></span>Top Social Posts<span class="sp-toggle" id="sp-toggle">&#9660;</span></div>
  <div id="social-posts" style="padding:8px;display:none"></div>
</div>
```

**Commit message:** `feat: add Social Pulse HTML skeleton and CSS styles`

---

### Task 3: Add frontend JS — fetch, render Social Pulse and Social Posts

**Files:**
- Modify: `public/index.html` (JS section)

**Add before `// ===== INIT =====` (line 2219):**

New global `LC={}` and `lcLoaded=false`.

`fetchLC()` function: fetches `/api/lunarcrush`, stores in `window.LC`, updates timestamp in `#lc-time` (shows "Xm ago"), calls `renderSocial()`.

`fmtBig(n)` helper: formats large numbers (194714354 -> "194.7M", 330241 -> "330.2K").

`renderSocial()` function: Gets `LC[S.coin]`, renders 7 cards into `#social-metrics` using existing `buildMC()`:
1. Galaxy Score (0-100): green >=70, cyan >=40, red <40
2. Social Sentiment (0-100%): green >=70, yellow >=40, red <40
3. Social Dominance (%): purple, bar = sd*3 capped at 100
4. Engagements 24h: pink, bar = log10 scale
5. Mentions 24h: orange, bar = log10 scale
6. Creators 24h: cyan, bar = log10 scale
7. AltRank (#N): green <=50, yellow <=200, red >200, bar = inverted (lower rank = more bar)

`renderSocialPosts()` function: renders top 5 posts from `LC[S.coin].top_posts` into `#social-posts`. Each post: platform icon (colored circle with letter), text (2-line clamp), meta row (creator, followers, engagements, view link). Shows/hides `#social-posts-card` based on data availability.

`toggleSocialPosts()` function: toggles `#social-posts` display and rotates the arrow icon.

**Wire up in `init()` (after line 2266):**
```javascript
fetchLC();setInterval(fetchLC,600000); // every 10 min
```

**Add to `renderAll()` (line 1447):** append `if(lcLoaded)renderSocial()` at the end.

**Add to `switchCoin()` (after renderAll call around line 593):** call `renderSocial()`.

**Commit message:** `feat: add Social Pulse rendering with LunarCrush data`

---

### Task 4: Enhance Market Sentiment metric with real LunarCrush sentiment

**Files:**
- Modify: `public/index.html` (lines 763-765 in `renderMetrics()`)

**Replace the 3-line sentiment block** (lines 763-765) with logic that:
1. Checks `LC[ck]` for real sentiment value
2. Uses LC sentiment as primary if available, else falls back to `S.fg`
3. Shows F&G as subtitle text when LC is primary: `"Bullish (F&G: 42)"`
4. Adds live indicator dot to label when LC data active

**Commit message:** `feat: use real LunarCrush sentiment in Market Sentiment card`

---

### Task 5: Enhance Serezha signals with real LunarCrush sentiment

**Files:**
- Modify: `public/index.html` (line 1354 in `serezhaAnalyze()`)

**Replace** `var fg=S.fg||50;` **with:**
```javascript
var lcD=LC[ck];var fg=(lcD&&lcD.sentiment!==null)?lcD.sentiment:(S.fg||50);
```

This means Serezha uses real per-coin social sentiment instead of the shared F&G index. Critical for XMR and FART.

**Commit message:** `feat: use real LunarCrush sentiment in Serezha signals`

---

### Task 6: Add 3 new LunarCrush-based FVP trading signals

**Files:**
- Modify: `public/index.html` (lines 1346, 1793, 1836)

**Step 1:** Add 3 entries to `SIGNAL_NAMES` (line 1346):
- `lc_sent_div`: 'Сентимент диверг.'
- `lc_social_spike`: 'Соц. всплеск'
- `lc_galaxy_drop`: 'Galaxy коллапс'

**Step 2:** Add `_coin:coin` to the return object in `generateMetrics()` (line 1793) so `analyzeSignals()` can look up the coin key.

**Step 3:** In `analyzeSignals()`, after OI spike check (line 1836) and before the `// Tally` comment, add 3 signal checks:

1. **Sentiment divergence** (`lc_sent_div`): sentiment > 70 AND percent_change_24h < -3% = contrarian long (str 1.0). sentiment < 30 AND percent_change_24h > 3% = contrarian short (str 1.0).
2. **Social volume spike** (`lc_social_spike`): interactions > 2x baseline average = direction-neutral (str 0.8). Baselines: btc=150M, eth=25M, sol=20M, xmr/fart=300K.
3. **Galaxy Score collapse** (`lc_galaxy_drop`): galaxy_score < 30 = short (str 0.9).

Look up LC data via: `var coinKey=Object.keys(COINS).find(function(k){return COINS[k]===m._coin})||''; var lcD=LC[coinKey];`

Uses the `fmtBig()` function from Task 3.

**Commit message:** `feat: add 3 LunarCrush-based FVP trading signals`

---

### Task 7: Enhance voice commentary with LunarCrush data

**Files:**
- Modify: `api/generate-voice.js`

**Step 1:** After `buildDataSummary()` (after line 91), add:
- `fetchLCData()`: reads `lunarcrush_cache` table directly from DB, returns `{btc:{...},...}`
- `buildLCSummary(lcData)`: formats LC data as text block for GPT prompt. Per coin: sentiment, galaxy_score, social_dominance, engagements, creators, top post text+engagement. Uses a `formatBig()` helper.

**Step 2:** In handler (after line 284, after `buildDataSummary`), add:
```javascript
var lcData = await fetchLCData();
var lcSummary = buildLCSummary(lcData);
if (lcSummary) dataSummary += lcSummary;
```

The output format appended to dataSummary:
```
=== SOCIAL INTELLIGENCE (LunarCrush) ===
  BTC: Sentiment 84%, Galaxy Score 56.7, Social Dominance 23.9%, 194.7M engagements, 71.1K creators
  Top post: "CZ revealed he sold his apartment..." (175.8K engagements, @Vivek4real_)
  ETH: Sentiment 88%, Galaxy Score 65.4, ...
```

**Commit message:** `feat: enrich Mihalich voice commentary with LunarCrush data`

---

### Task 8: Update docs and deploy

**Files:**
- Modify: `docs/API-ENDPOINTS.md` — add `/api/lunarcrush` endpoint docs, `lunarcrush_cache` table schema, `LUNARCRUSH_API_KEY` env var
- Modify: `CLAUDE.md` — add `api/lunarcrush.js` to key files table

**Deploy steps:**
1. Set `LUNARCRUSH_API_KEY` in Vercel dashboard
2. `npx vercel --prod --yes`
3. Trigger initial fetch: `curl "https://btc-liquidity-dashboard.vercel.app/api/lunarcrush?cron=1"`
4. Verify all sections render at live URL

**Commit message:** `docs: add LunarCrush API endpoint and update project docs`
