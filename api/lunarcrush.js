const { neon } = require('@neondatabase/serverless');

const sql = neon(process.env.DATABASE_URL);

var COIN_MAP = {
  btc: 'bitcoin',
  eth: 'ethereum',
  sol: 'solana',
  xmr: 'monero',
  fart: 'fartcoin'
};

var PLATFORM_MAP = {
  'tweet': 'x',
  'reddit-post': 'reddit',
  'youtube-video': 'youtube',
  'tiktok-video': 'tiktok',
  'instagram-post': 'instagram',
  'news': 'news'
};

function sleep(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

async function ensureTable() {
  await sql`CREATE TABLE IF NOT EXISTS lunarcrush_cache (
    coin_key TEXT PRIMARY KEY,
    data JSONB NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )`;
}

async function apiFetch(path) {
  var apiKey = process.env.LUNARCRUSH_API_KEY;
  var url = 'https://lunarcrush.com/api4/public/' + path;
  var response = await fetch(url, {
    headers: { 'Authorization': 'Bearer ' + apiKey }
  });
  if (!response.ok) {
    throw new Error('LunarCrush ' + response.status + ' for ' + path);
  }
  return response.json();
}

// Primary: coins time-series has galaxy_score, alt_rank, sentiment,
// social_dominance, interactions, posts_active, contributors_active,
// market_cap, volume_24h, close — all in one endpoint
async function fetchCoinTimeSeries(slug) {
  var json = await apiFetch('coins/' + slug + '/time-series/v2?bucket=day&interval=1w');
  var entries = json.data;
  if (!entries || !entries.length) {
    throw new Error('No time-series data for ' + slug);
  }

  var latest = entries[entries.length - 1];

  // Compute percent changes from price history
  var prevDay = entries.length >= 2 ? entries[entries.length - 2] : null;
  var weekAgo = entries[0];

  var pct24h = (prevDay && prevDay.close) ? ((latest.close - prevDay.close) / prevDay.close * 100) : null;
  var pct7d = (weekAgo && weekAgo.close) ? ((latest.close - weekAgo.close) / weekAgo.close * 100) : null;

  var metrics = {};

  // Social metrics
  if (latest.galaxy_score != null) metrics.galaxy_score = latest.galaxy_score;
  if (latest.alt_rank != null) metrics.alt_rank = latest.alt_rank;
  if (latest.sentiment != null) metrics.sentiment = latest.sentiment;
  if (latest.social_dominance != null) metrics.social_dominance = latest.social_dominance;
  if (latest.interactions != null) metrics.interactions = latest.interactions;
  if (latest.posts_active != null) metrics.posts_active = latest.posts_active;
  if (latest.contributors_active != null) metrics.contributors_active = latest.contributors_active;

  // Market metrics
  if (latest.market_cap != null) metrics.market_cap = latest.market_cap;
  if (latest.volume_24h != null) metrics.volume_24h = latest.volume_24h;
  if (latest.close != null) {
    metrics.close = latest.close;
    metrics.price = latest.close;
  }
  if (pct24h != null) metrics.percent_change_24h = Math.round(pct24h * 100) / 100;
  if (pct7d != null) metrics.percent_change_7d = Math.round(pct7d * 100) / 100;

  return metrics;
}

// Fallback: topic endpoint for coins not in the coins database (e.g. fartcoin)
// Maps: interactions_24h->interactions, num_contributors->contributors_active,
//        num_posts->posts_active, topic_rank->alt_rank,
//        types_sentiment (dict) -> sentiment (weighted avg)
async function fetchTopicFallback(slug) {
  var json = await apiFetch('topic/' + slug + '/v1');
  var data = json.data || json;
  if (!data || typeof data !== 'object') return null;

  var metrics = {};

  if (data.interactions_24h != null) metrics.interactions = data.interactions_24h;
  if (data.num_contributors != null) metrics.contributors_active = data.num_contributors;
  if (data.num_posts != null) metrics.posts_active = data.num_posts;
  if (data.topic_rank != null) metrics.alt_rank = data.topic_rank;

  // Compute weighted average sentiment from per-platform data
  if (data.types_sentiment && typeof data.types_sentiment === 'object') {
    var vals = Object.values(data.types_sentiment);
    if (vals.length > 0) {
      var sum = 0;
      for (var i = 0; i < vals.length; i++) sum += vals[i];
      metrics.sentiment = Math.round(sum / vals.length);
    }
  }

  return Object.keys(metrics).length > 0 ? metrics : null;
}

// Fetch top social posts from the topic posts endpoint
async function fetchTopPosts(slug) {
  try {
    var json = await apiFetch('topic/' + slug + '/posts/v1');
    var posts = json.data;
    if (!posts || !Array.isArray(posts) || posts.length === 0) return [];

    return posts.slice(0, 5).map(function(p) {
      return {
        text: p.post_title || (p.post_description ? p.post_description.substring(0, 200) : ''),
        platform: PLATFORM_MAP[p.post_type] || p.post_type,
        creator: p.creator_display_name || p.creator_name || '',
        followers: p.creator_followers || 0,
        engagements: p.interactions_24h || p.interactions_total || 0,
        url: p.post_link || ''
      };
    });
  } catch (e) {
    console.error('Failed to fetch posts for ' + slug + ':', e.message);
    return [];
  }
}

async function handleCron(res) {
  await ensureTable();

  var results = {};
  var coinKeys = Object.keys(COIN_MAP);

  // Phase 1: Fetch metrics for all coins (5 API calls)
  var metricsMap = {};
  for (var i = 0; i < coinKeys.length; i++) {
    var ck = coinKeys[i];
    var slug = COIN_MAP[ck];

    try {
      metricsMap[ck] = await fetchCoinTimeSeries(slug);
      results[ck] = 'ok';
    } catch (e) {
      console.log('Time-series failed for ' + ck + ':', e.message);
      try {
        var fallback = await fetchTopicFallback(slug);
        if (fallback) {
          metricsMap[ck] = fallback;
          results[ck] = 'ok (topic fallback)';
        } else {
          results[ck] = 'error: no data from fallback';
        }
      } catch (e2) {
        console.error('All fetches failed for ' + ck + ':', e2.message);
        results[ck] = 'error: ' + e.message;
      }
    }

    if (i < coinKeys.length - 1) await sleep(2000);
  }

  // Phase 2: Fetch top posts for all coins (5 more API calls)
  for (var i = 0; i < coinKeys.length; i++) {
    var ck = coinKeys[i];
    if (!metricsMap[ck]) continue;

    var posts = await fetchTopPosts(COIN_MAP[ck]);
    if (posts.length > 0) metricsMap[ck].top_posts = posts;

    if (i < coinKeys.length - 1) await sleep(2000);
  }

  // Phase 3: Store all data in DB
  for (var i = 0; i < coinKeys.length; i++) {
    var ck = coinKeys[i];
    if (!metricsMap[ck]) continue;

    try {
      var data = JSON.stringify(metricsMap[ck]);
      await sql`INSERT INTO lunarcrush_cache (coin_key, data, updated_at)
        VALUES (${ck}, ${data}::jsonb, NOW())
        ON CONFLICT (coin_key) DO UPDATE SET data = ${data}::jsonb, updated_at = NOW()`;
    } catch (e) {
      console.error('DB store error for ' + ck + ':', e.message);
      results[ck] = 'db error: ' + e.message;
    }
  }

  return res.status(200).json({
    ok: true,
    results: results,
    ts: new Date().toISOString()
  });
}

async function handleGet(res) {
  await ensureTable();

  var rows = await sql`SELECT coin_key, data, updated_at FROM lunarcrush_cache ORDER BY coin_key`;

  var coins = {};
  var latestTs = null;

  rows.forEach(function(row) {
    coins[row.coin_key] = row.data;
    if (!latestTs || new Date(row.updated_at) > new Date(latestTs)) {
      latestTs = row.updated_at;
    }
  });

  return res.status(200).json({
    coins: coins,
    updated_at: latestTs || null
  });
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    // Cron mode: triggered by Vercel cron header or ?cron=1 query param
    var isCron = req.headers['x-vercel-cron'] || req.query.cron === '1';

    if (isCron) {
      return await handleCron(res);
    } else {
      return await handleGet(res);
    }
  } catch (e) {
    console.error('LunarCrush API error:', e);
    return res.status(500).json({ error: e.message });
  }
};
