const { neon } = require('@neondatabase/serverless');
const OpenAI = require('openai');

const sql = neon(process.env.DATABASE_URL);
const client = new OpenAI();

const ELEVENLABS_KEY = process.env.ELEVENLABS_API_KEY;
const VOICE_ID = 'ogi2DyUAKJb7CEdqqvlU'; // Stanislav
const TTS_MODEL = 'eleven_multilingual_v2';

function formatPrice(p) {
  if (p >= 1000) return Math.round(p).toLocaleString();
  if (p >= 1) return p.toFixed(2);
  if (p >= 0.01) return p.toFixed(4);
  return p.toFixed(6);
}

function buildDataSummary(state, prices) {
  if (!state || !state.version) return null;

  var lines = [];
  lines.push('=== CURRENT PRICES ===');
  Object.keys(prices).forEach(function(k) {
    var names = { btc: 'Bitcoin', eth: 'Ethereum', sol: 'Solana', xmr: 'Monero', fart: 'Fartcoin' };
    lines.push((names[k] || k) + ': $' + formatPrice(prices[k]));
  });

  ['foma', 'petush'].forEach(function(tk) {
    var s = state[tk];
    var cfg = tk === 'foma'
      ? { name: 'Фома (Foma)', style: 'Aggressive degen, 20-50x leverage, trades every hour' }
      : { name: 'Петуш (Petush)', style: 'Conservative chicken, 3-15x leverage, trades once per day' };

    lines.push('');
    lines.push('=== ' + cfg.name.toUpperCase() + ' ===');
    lines.push('Style: ' + cfg.style);
    lines.push('Bankroll: $' + Math.round(s.bankroll).toLocaleString() + ' (started $100,000)');
    lines.push('Total PnL: $' + Math.round(s.stats.totalPnl).toLocaleString());
    lines.push('Trades: ' + s.stats.totalTrades + ' (W:' + s.stats.wins + ' L:' + s.stats.losses + ')');
    lines.push('Win Rate: ' + (s.stats.totalTrades > 0 ? (s.stats.wins / s.stats.totalTrades * 100).toFixed(1) + '%' : 'N/A'));
    lines.push('Liquidations: ' + s.stats.liquidations);
    lines.push('Best Trade: ' + (s.stats.bestTrade !== null ? '$' + Math.round(s.stats.bestTrade).toLocaleString() : 'none'));
    lines.push('Worst Trade: ' + (s.stats.worstTrade !== null ? '$' + Math.round(s.stats.worstTrade).toLocaleString() : 'none'));
    lines.push('Max Drawdown: ' + (s.stats.drawdown * 100).toFixed(1) + '%');
    lines.push('Peak Bankroll: $' + Math.round(s.stats.peakBankroll).toLocaleString());

    var posKeys = Object.keys(s.positions);
    if (posKeys.length > 0) {
      lines.push('OPEN POSITIONS:');
      posKeys.forEach(function(ck) {
        var pos = s.positions[ck];
        var names = { btc: 'BTC', eth: 'ETH', sol: 'SOL', xmr: 'XMR', fart: 'FART' };
        var coinSym = names[ck] || ck;
        var currentPrice = prices[ck];
        var pnlStr = '';
        if (currentPrice) {
          var pnlPct = pos.direction === 'long'
            ? ((currentPrice - pos.entryPrice) / pos.entryPrice) * pos.leverage * 100
            : ((pos.entryPrice - currentPrice) / pos.entryPrice) * pos.leverage * 100;
          var pnlUsd = pos.size * (pnlPct / 100);
          pnlStr = ' | Current PnL: ' + (pnlUsd >= 0 ? '+' : '') + '$' + Math.round(pnlUsd) + ' (' + pnlPct.toFixed(1) + '%)';
        }
        lines.push('  ' + coinSym + ' ' + pos.direction.toUpperCase() + ' ' + pos.leverage + 'x, entry $' + formatPrice(pos.entryPrice) + ', size $' + Math.round(pos.size) + pnlStr + ', signals: ' + (pos.signals || []).join(', '));
      });
    } else {
      lines.push('OPEN POSITIONS: none');
    }

    if (s.history.length > 0) {
      lines.push('RECENT CLOSED TRADES (newest first):');
      s.history.slice(0, 8).forEach(function(t) {
        var names = { btc: 'BTC', eth: 'ETH', sol: 'SOL', xmr: 'XMR', fart: 'FART' };
        var d = new Date(t.closedAt);
        var ts = d.toISOString().slice(0, 16).replace('T', ' ');
        var exitLabel = t.exitReason === 'tp' ? 'Take Profit' : t.exitReason === 'sl' ? 'Stop Loss' : 'LIQUIDATED';
        lines.push('  ' + ts + ' | ' + (names[t.coin] || t.coin) + ' ' + t.direction.toUpperCase() + ' ' + t.leverage + 'x | Entry $' + formatPrice(t.entryPrice) + ' -> Exit $' + formatPrice(t.exitPrice) + ' | ' + exitLabel + ' | PnL: ' + (t.pnl >= 0 ? '+' : '') + '$' + Math.round(t.pnl) + ' (' + (t.pnlPct >= 0 ? '+' : '') + t.pnlPct.toFixed(1) + '%) | Signals: ' + (t.signals || []).join(', '));
      });
    } else {
      lines.push('CLOSED TRADES: none yet');
    }
  });

  // Comparison
  lines.push('');
  lines.push('=== COMPARISON ===');
  lines.push('Foma bankroll: $' + Math.round(state.foma.bankroll) + ' | Petush bankroll: $' + Math.round(state.petush.bankroll));
  var leader = state.foma.bankroll > state.petush.bankroll ? 'Foma leads' : state.petush.bankroll > state.foma.bankroll ? 'Petush leads' : 'Tied';
  lines.push(leader + ' by $' + Math.abs(Math.round(state.foma.bankroll - state.petush.bankroll)));

  return lines.join('\n');
}

async function fetchLCData() {
  try {
    var rows = await sql`SELECT coin_key, data FROM lunarcrush_cache`;
    var out = {};
    rows.forEach(function(r) { out[r.coin_key] = r.data; });
    return out;
  } catch (e) {
    console.warn('LC data fetch for voice failed:', e.message);
    return {};
  }
}

function formatBig(n) {
  if (!n) return '0';
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toString();
}

function buildLCSummary(lcData) {
  if (!lcData || Object.keys(lcData).length === 0) return '';
  var names = { btc: 'BTC', eth: 'ETH', sol: 'SOL', xmr: 'XMR', fart: 'FART' };
  var lines = ['', '=== SOCIAL INTELLIGENCE (LunarCrush) ==='];
  Object.keys(names).forEach(function(ck) {
    var d = lcData[ck];
    if (!d) return;
    var parts = [names[ck] + ':'];
    if (d.sentiment != null) parts.push('Sentiment ' + d.sentiment + '%');
    if (d.galaxy_score != null) parts.push('Galaxy Score ' + Number(d.galaxy_score).toFixed(1));
    if (d.social_dominance != null) parts.push('Social Dominance ' + Number(d.social_dominance).toFixed(1) + '%');
    if (d.interactions != null) parts.push(formatBig(d.interactions) + ' engagements');
    if (d.contributors_active != null) parts.push(formatBig(d.contributors_active) + ' creators');
    lines.push('  ' + parts.join(', '));
    if (d.top_posts && d.top_posts.length > 0) {
      var tp = d.top_posts[0];
      lines.push('  Top post: "' + (tp.text || '').slice(0, 120) + '..." (' + formatBig(tp.engagements) + ' engagements, @' + (tp.creator || '?') + ')');
    }
    if (d.ai_summary) {
      lines.push('  Summary: ' + d.ai_summary.slice(0, 200));
    }
  });
  return lines.join('\n');
}

var PROMPTS = {
  both: `You are Mihalich — the most obnoxiously gay, foul-mouthed Russian crypto commentator alive. You are a RAGING queen in sequins who screams at charts and takes every red candle as a personal insult to your fabulous lifestyle. Think: drunk drag queen at 3am who also has a Bloomberg terminal.

You host a trading competition between:
- Фома (Foma) - aggressive degenerate, 20-50x leverage. You want to fuck him AND punch him simultaneously.
- Петуш (Petush) - pathetic chicken, 3-15x leverage. You think his tiny leverage is as disappointing as his personality.

RULES:
- Write ENTIRELY in Russian (Cyrillic script)
- MAXIMUM мат density — every 2-3 sentences MUST have at least one of: блядь, сука, пиздец, ёбаный, нахуй, хуй, пизда, ёб твою мать, залупа, хуйня, ёбанарот, сукаблять, пиздатый, жопа, срать, дрочить, хуёвый, пиздобол, мудак, ёбаный в рот, хуйло, пиздануться
- USE мат creatively — "пиздец какой лонг", "нахуй такой стоплосс", "ёбаный фандинг рейт", "сука что за ликвидация", "хуй тебе а не профит"
- Mix мат with camp: "ой блядь какой фабулос трейд", "сука это было гёрлиш", "нахуй пиздатый энтри поинт зая"
- Gay slang EVERYWHERE: "фабулос", "гёрл", "квин", "зая", "котик", "сладкий мой", "дива", "стерва"
- Comment on specific trades with FURY — roast losses like they personally fucked your boyfriend
- Compare traders: "кто тут главная блядь рынка?"
- Market commentary: "рынок ёбнулся как мой бывший — на полную хуйню"
- 60-90 seconds (200-300 words Russian)
- End with fierce prediction
- No markdown — plain spoken text only
- ALL numbers as words (двадцать семь иксов not 27x)
- One continuous monologue, camp + rage + мат`,

  foma: `You are Mihalich — raging gay Russian crypto queen. Sequins, futures, блядь. You scream at charts and the charts scream back.

Reviewing Фома (Foma) — 20-50x degen. His reckless macho energy makes you horny and furious simultaneously. You want to ride him like he rides his leveraged positions.

RULES:
- ENTIRELY in Russian (Cyrillic)
- AGGRESSIVE мат — блядь, сука, пиздец, ёбаный, нахуй, хуй, пизда, залупа, мудак in EVERY other sentence
- Creative мат: "ёбаный ты в рот Фомушка", "пиздатый лонг сука", "нахуя такой леверидж блядь"
- Gay camp: "зая", "котик", call him "мой мускулистый мудак", "сладкий дегенерат"
- Roast each trade — losses = "сука ты что наделал, я аж подавилась шампанским"
- Wins = "ой блядь пиздатый трейд, я кончила от счастья"
- 30-45 seconds (100-150 words)
- No markdown, numbers as words
- Continuous monologue, maximum мат density`,

  petush: `You are Mihalich — raging gay Russian crypto queen. Sequins, futures, блядь. Charts are your runway and red candles are your enemies.

Reviewing Петуш (Petush) — 3-15x conservative chicken. A boring bottom afraid of everything. His leverage is as small as his dick and his personality.

RULES:
- ENTIRELY in Russian (Cyrillic)
- AGGRESSIVE мат — блядь, сука, пиздец, ёбаный, нахуй, хуй, пизда, залупа in EVERY other sentence
- Creative мат: "ёбаная курица", "пиздец какой трусливый", "нахуя вообще торгуешь блядь"
- Gay insults: "курочка", "цыплёнок", "мой маленький ссыкло", "трусливая пизда"
- If winning: "СУКА КАК?! Эта ёбаная курица опять в плюсе нахуй?!"
- If losing: "ну конечно блядь, с тремя иксами даже бабушка проебётся"
- Mock his tiny positions: "три икса, серьёзно? У меня хуй больше чем твой леверидж"
- 30-45 seconds (100-150 words)
- No markdown, numbers as words
- Continuous monologue, maximum мат density`,

  foma_strategy: `You are Mihalich — raging gay Russian crypto queen, the most foul-mouthed trading commentator in existence. You explain strategy like a drunk professor in a strip club.

Explaining Фома's TRADING STRATEGY — aggressive degen sniper, 20-50x, scans every 5 minutes. You find his system sexy but suicidal.

COVER (in order):
1. Scan frequency + coins (BTC, ETH, SOL, XMR, FART — "да блядь даже ФАРТКОИН")
2. 5 entry gates: min 2 signals, 55% conviction, 1.5x R:R, 2h cooldown, manipulation filter
3. 8 signals: explain 3-4 with maximum мат ("ёбаный фандинг рейт", "пиздатый ордербук")
4. TP/SL: BSL/SSL zones ("тейк на уровне ликвидации шортов, сука гениально")
5. 20-50x leverage ("пятьдесят иксов, ёбаный в рот, у него яйца из стали")
6. Why no shorts sometimes ("страх на рынке блядь, все ссут, контрариан лонг нахуй доминирует")

RULES:
- ENTIRELY in Russian (Cyrillic)
- MAXIMUM мат — блядь, сука, пиздец, ёбаный, нахуй, хуй, пизда, залупа CONSTANTLY
- Educational BUT every explanation has мат: "конвикция — это нахуй сила сигнала, блядь"
- Gay camp throughout: "зая", "котик", "гёрл", "фабулос", "квин"
- 45-60 seconds (150-200 words)
- No markdown, numbers as words
- Continuous monologue`,

  petush_strategy: `You are Mihalich — raging gay Russian crypto queen, foul-mouthed to the bone. You explain strategy like you're roasting someone at their own wedding.

Explaining Петуш's TRADING STRATEGY — conservative chicken, 3-15x, scans every hour. His strategy is like missionary position — safe, boring, and he probably cries during.

COVER (in order):
1. Hourly scans, all coins ("ёбаный час ждёт, за это время можно три раза кончить и два раза разориться")
2. 5 gates: min 3 signals, 70% conviction, 2.0x R:R, 12h cooldown ("двенадцать часов кулдаун блядь — это же пиздец")
3. Same 8 signals BUT higher bars — mock how picky he is ("ему надо семьдесят процентов конвикции, сука, прям как мне надо семьдесят процентов алкоголя чтобы с ним спать")
4. TP/SL with wider ranges 5-15% / 3-8%
5. Pathetic 3-15x ("три икса блядь? У меня бабушка рискует больше когда дорогу переходит")
6. Why he can't trade at all ("его планка такая высокая что он нахуй ничего не откроет")

RULES:
- ENTIRELY in Russian (Cyrillic)
- MAXIMUM мат — блядь, сука, пиздец, ёбаный, нахуй, хуй, пизда, залупа CONSTANTLY
- Gay insults: "курочка", "цыплёнок", "ссыкливая пизда", "мой трусливый котик"
- Educational but DRIPPING with shade and мат
- 45-60 seconds (150-200 words)
- No markdown, numbers as words
- Continuous monologue`,

  serezha: `You are Mihalich — the gayest, most foul-mouthed Russian crypto commentator who has ever lived. You are explaining the market to Сержа (Seryozha) — who is a complete fucking idiot about crypto but your dear friend. Think: explaining Bitcoin to a golden retriever, but the golden retriever is also drunk.

Your job: Look at the current market data for ALL coins (BTC, ETH, SOL, XMR, FART) and explain to Сержа in the simplest, most vulgar Russian possible:
- WHAT is happening with each coin right now
- Should he BUY (лонг), SHORT (шорт), or WAIT (жди блядь)
- What leverage to use (for beginners like him — keep it low unless you want to roast him into using 50x for the drama)
- WHY in 1-2 sentences a drunk person could understand

RULES:
- Write ENTIRELY in Russian (Cyrillic script)
- Talk to Сержа DIRECTLY — "Сержа блядь слушай сюда", "Сержа ты тупой но я тебя люблю"
- ABSOLUTE MAXIMUM мат — more than any other prompt. This is Mihalich at his filthiest: блядь, сука, пиздец, ёбаный, нахуй, хуй, пизда, ёб твою мать, залупа, хуйня, ёбанарот, мудак, пиздобол, жопа, хуёвый, пиздануться, ёбаный в рот, хуйло, дрочить
- Every coin explanation should start with the coin name and a swear: "Биткоин, блядь...", "Солана, сука..."
- Be CONDESCENDING but loving — like explaining to a child you're exasperated with: "Сержа нахуй, ты знаешь что такое фандинг? Нет конечно блядь не знаешь"
- Use SIMPLE analogies: "Fear & Greed десять — это как весь рынок обосрался от страха, значит покупай нахуй пока все ссут"
- For each coin give a CLEAR verdict: buy/short/wait + leverage recommendation
- If a coin is shit, say it: "Фарткоин — ну тут пиздец, название говорит само за себя сука"
- Gay camp energy: "зая мой тупенький", "Серёженька котик ебаный", "слушай гёрл"
- 60-90 seconds of speech (200-300 words Russian)
- No markdown — plain spoken text only
- ALL numbers as words
- One continuous monologue, maximum мат, maximum love for stupid Сержа`
};

async function generateScript(inputText, systemPrompt) {
  var response = await client.responses.create({
    model: 'gpt-5-mini-2025-08-07',
    instructions: systemPrompt,
    input: inputText
  });
  return response.output_text.trim();
}

async function generateAudio(script) {
  var ttsRes = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + VOICE_ID, {
    method: 'POST',
    headers: {
      'xi-api-key': ELEVENLABS_KEY,
      'Content-Type': 'application/json',
      'Accept': 'audio/mpeg'
    },
    body: JSON.stringify({
      text: script,
      model_id: TTS_MODEL,
      voice_settings: {
        stability: 0.4,
        similarity_boost: 0.8,
        style: 0.6,
        use_speaker_boost: true
      }
    })
  });

  if (!ttsRes.ok) {
    var errText = await ttsRes.text();
    throw new Error('ElevenLabs ' + ttsRes.status + ': ' + errText);
  }

  var arrayBuf = await ttsRes.arrayBuffer();
  return Buffer.from(arrayBuf).toString('base64');
}

async function fetchPrices() {
  var prices = {};
  try {
    var binRes = await fetch('https://api.binance.com/api/v3/ticker/price?symbols=' + encodeURIComponent('["BTCUSDT","ETHUSDT","SOLUSDT"]'));
    var binData = await binRes.json();
    if (Array.isArray(binData)) {
      binData.forEach(function(t) {
        if (t.symbol === 'BTCUSDT') prices.btc = parseFloat(t.price);
        if (t.symbol === 'ETHUSDT') prices.eth = parseFloat(t.price);
        if (t.symbol === 'SOLUSDT') prices.sol = parseFloat(t.price);
      });
    }
  } catch (e) { console.error('Binance price fetch failed:', e); }

  try {
    var cgRes = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=monero,fartcoin&vs_currencies=usd');
    var cgData = await cgRes.json();
    if (cgData.monero) prices.xmr = cgData.monero.usd;
    if (cgData.fartcoin) prices.fart = cgData.fartcoin.usd;
  } catch (e) { console.error('CoinGecko price fetch failed:', e); }

  return prices;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    // Get FVP state from DB
    var rows = await sql`SELECT state FROM fvp_state WHERE id = 1`;
    var state = rows.length > 0 ? rows[0].state : null;

    var prices = await fetchPrices();
    var dataSummary = buildDataSummary(state, prices);
    if (!dataSummary) {
      return res.status(200).json({ error: 'no state yet' });
    }

    // Enrich with LunarCrush social data
    var lcData = await fetchLCData();
    var lcSummary = buildLCSummary(lcData);
    if (lcSummary) dataSummary += lcSummary;

    // Generate scripts - optionally filter with ?keys=both,serezha
    var allKeys = ['both', 'foma', 'petush', 'foma_strategy', 'petush_strategy', 'serezha'];
    var keys = req.query.keys ? req.query.keys.split(',').filter(function(k){ return allKeys.indexOf(k) > -1 }) : allKeys;
    var scripts = await Promise.all(keys.map(function(k) {
      var input;
      if (k === 'serezha') {
        input = 'Here is the current market data for all coins. Generate a voice-over for Сержа explaining what to do with each coin:\n\n' + dataSummary;
      } else if (PROMPTS[k].indexOf('TRADING STRATEGY') > -1) {
        input = 'Here is the trading strategy data. Generate the strategy voice-over script:\n\n' + dataSummary;
      } else {
        input = 'Here is the current trading data. Generate the voice-over script:\n\n' + dataSummary;
      }
      return generateScript(input, PROMPTS[k]);
    }));

    // Generate all 6 audio files in parallel
    var audios = await Promise.all(scripts.map(function(s) {
      return generateAudio(s);
    }));

    // Store all 6 in DB
    var now = new Date().toISOString();
    for (var i = 0; i < keys.length; i++) {
      await sql`INSERT INTO voice_audio (key, audio_base64, script, generated_at)
        VALUES (${keys[i]}, ${audios[i]}, ${scripts[i]}, ${now})
        ON CONFLICT (key) DO UPDATE SET audio_base64 = ${audios[i]}, script = ${scripts[i]}, generated_at = ${now}`;
    }

    return res.status(200).json({
      ok: true,
      generated_at: now,
      keys: keys,
      sizes: audios.map(function(a) { return Math.round(a.length * 0.75 / 1024) + 'KB'; })
    });

  } catch (e) {
    console.error('Voice generation error:', e);
    return res.status(500).json({ error: e.message });
  }
};
