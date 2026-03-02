const { neon } = require('@neondatabase/serverless');

const sql = neon(process.env.DATABASE_URL);

var COIN_MAP = {
  btc: 'bitcoin',
  eth: 'ethereum',
  sol: 'solana',
  xmr: 'monero',
  fart: 'fartcoin'
};

var METRIC_KEYS = [
  'galaxy_score', 'alt_rank', 'sentiment', 'social_dominance',
  'interactions', 'posts_active', 'contributors_active',
  'percent_change_24h', 'percent_change_7d',
  'market_cap', 'volume_24h', 'close'
];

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

function extractMetrics(raw) {
  var data = raw && raw.data ? raw.data : raw;
  if (!data || typeof data !== 'object') return null;

  var metrics = {};
  METRIC_KEYS.forEach(function(k) {
    if (data[k] !== undefined && data[k] !== null) {
      metrics[k] = data[k];
    }
  });

  // Map 'close' to 'price' for frontend clarity
  if (metrics.close !== undefined) {
    metrics.price = metrics.close;
  }

  // Extract top posts (first 5) if available
  if (data.top_posts && Array.isArray(data.top_posts)) {
    metrics.top_posts = data.top_posts.slice(0, 5);
  } else if (data.posts && Array.isArray(data.posts)) {
    metrics.top_posts = data.posts.slice(0, 5);
  }

  // Extract AI summary if available
  if (data.ai_summary) {
    metrics.ai_summary = data.ai_summary;
  }

  return metrics;
}

function extractMetricsFromText(text) {
  // Fallback: regex parsing if API returns markdown/text instead of JSON
  var metrics = {};
  var patterns = {
    galaxy_score: /galaxy.?score[:\s]+(\d+(?:\.\d+)?)/i,
    alt_rank: /alt.?rank[:\s]+(\d+)/i,
    sentiment: /sentiment[:\s]+(\d+(?:\.\d+)?)/i,
    social_dominance: /social.?dominance[:\s]+(\d+(?:\.\d+)?)/i,
    interactions: /interactions[:\s]+([\d,]+)/i,
    posts_active: /posts?.?active[:\s]+([\d,]+)/i,
    contributors_active: /contributors?.?active[:\s]+([\d,]+)/i,
    percent_change_24h: /(?:24h|percent.?change.?24)[:\s]+([+-]?\d+(?:\.\d+)?)/i,
    percent_change_7d: /(?:7d|percent.?change.?7)[:\s]+([+-]?\d+(?:\.\d+)?)/i,
    market_cap: /market.?cap[:\s]+\$?([\d,.]+[BMK]?)/i,
    volume_24h: /volume.?24h?[:\s]+\$?([\d,.]+[BMK]?)/i,
    close: /(?:price|close)[:\s]+\$?([\d,.]+)/i
  };

  Object.keys(patterns).forEach(function(key) {
    var match = text.match(patterns[key]);
    if (match) {
      var val = match[1].replace(/,/g, '');
      metrics[key] = parseFloat(val) || val;
    }
  });

  if (metrics.close !== undefined) {
    metrics.price = metrics.close;
  }

  return Object.keys(metrics).length > 0 ? metrics : null;
}

async function fetchCoin(coinKey, topic) {
  var apiKey = process.env.LUNARCRUSH_API_KEY;
  var url = 'https://lunarcrush.com/api4/public/topic/' + topic + '/v1';

  var response = await fetch(url, {
    headers: {
      'Authorization': 'Bearer ' + apiKey
    }
  });

  if (!response.ok) {
    throw new Error('LunarCrush ' + response.status + ' for ' + topic);
  }

  var contentType = response.headers.get('content-type') || '';
  var body = await response.text();

  // Try JSON parse first
  if (contentType.indexOf('application/json') > -1 || body.trim().charAt(0) === '{') {
    try {
      var json = JSON.parse(body);
      var metrics = extractMetrics(json);
      if (metrics && Object.keys(metrics).length > 0) return metrics;
    } catch (e) {
      // Fall through to text parsing
    }
  }

  // Fallback: regex extraction from text/markdown response
  var textMetrics = extractMetricsFromText(body);
  if (textMetrics) return textMetrics;

  throw new Error('Could not extract metrics for ' + topic);
}

async function handleCron(res) {
  await ensureTable();

  var results = {};
  var coinKeys = Object.keys(COIN_MAP);

  for (var i = 0; i < coinKeys.length; i++) {
    var coinKey = coinKeys[i];
    var topic = COIN_MAP[coinKey];

    try {
      var metrics = await fetchCoin(coinKey, topic);
      await sql`INSERT INTO lunarcrush_cache (coin_key, data, updated_at)
        VALUES (${coinKey}, ${JSON.stringify(metrics)}::jsonb, NOW())
        ON CONFLICT (coin_key) DO UPDATE SET data = ${JSON.stringify(metrics)}::jsonb, updated_at = NOW()`;
      results[coinKey] = 'ok';
    } catch (e) {
      console.error('LunarCrush fetch error for ' + coinKey + ':', e.message);
      results[coinKey] = 'error: ' + e.message;
    }

    // Stagger requests 1.5s apart to stay within 10 req/min rate limit
    if (i < coinKeys.length - 1) {
      await sleep(1500);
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
