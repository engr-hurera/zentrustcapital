const https = require("https");
const net = require("net");
const AppSetting = require("../models/AppSetting");
const { decryptPassword } = require("../utils/mt5Crypto");

const ALLOWED_PROVIDERS = ["none", "twelvedata", "finnhub", "custom"];
const CACHE_TTL_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 4500;

let quoteCache = {
  cacheKey: "",
  fetchedAt: 0,
  data: {},
  provider: "none",
  configured: false,
};

function isPrivateOrBlockedHost(hostname) {
  const host = String(hostname || "").trim().toLowerCase();
  if (!host) return true;

  if (
    host === "localhost" ||
    host === "metadata.google.internal" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }

  if (ipVersion === 6) {
    if (
      host === "::1" ||
      host === "::" ||
      host.startsWith("fe80:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("::ffff:127.") ||
      host.startsWith("::ffff:10.") ||
      host.startsWith("::ffff:169.254.") ||
      host.startsWith("::ffff:192.168.")
    ) {
      return true;
    }
    return false;
  }

  return false;
}

/**
 * Strictly validates custom market data API base URLs (HTTPS only, blocks loopback/private/metadata hosts).
 */
function validateCustomMarketBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    return { valid: false, reason: "Custom API base URL is required." };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: "Custom API base URL is not a valid URL." };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "Custom API base URL must use https://." };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: "Custom API base URL must not include credentials." };
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return {
      valid: false,
      reason: "Custom API base URL cannot target localhost or private network addresses.",
    };
  }

  return { valid: true, url: parsed.toString() };
}

function normalizeSymbolForDisplay(symbol) {
  return String(symbol || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/_.-]/g, "")
    .slice(0, 20);
}

function toTwelveDataSymbol(symbol) {
  const clean = normalizeSymbolForDisplay(symbol).replace("/", "");
  if (clean.length === 6) {
    return `${clean.slice(0, 3)}/${clean.slice(3)}`;
  }
  return normalizeSymbolForDisplay(symbol);
}

function toFinnhubSymbol(symbol) {
  const clean = normalizeSymbolForDisplay(symbol).replace("/", "");
  if (clean.length === 6) {
    return `OANDA:${clean.slice(0, 3)}_${clean.slice(3)}`;
  }
  return clean;
}

function httpsGetJson(urlString) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "https:" || isPrivateOrBlockedHost(parsed.hostname)) {
      return reject(new Error("Blocked outbound request URL."));
    }

    const req = https.get(
      parsed,
      {
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          Accept: "application/json",
          "User-Agent": `${(process.env.SITE_SHORT_NAME || "Portal").replace(/[^A-Za-z0-9_-]/g, "") || "Portal"}-Signals/1.0`,
        },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
          if (body.length > 1024 * 512) {
            req.destroy(new Error("Response payload too large."));
          }
        });
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`Market API returned HTTP ${res.statusCode}`));
          }
          try {
            return resolve(JSON.parse(body));
          } catch {
            return reject(new Error("Market API returned invalid JSON."));
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Market API request timed out."));
    });
    req.on("error", (err) => reject(err));
  });
}

function invalidateMarketCache() {
  quoteCache = {
    cacheKey: "",
    fetchedAt: 0,
    data: {},
    provider: "none",
    configured: false,
  };
}

async function loadDecryptedConfig() {
  const setting = await AppSetting.findOne({ key: "singleton" })
    .select("+marketApiKeyEnc marketApiProvider marketApiBaseUrl")
    .lean();

  if (!setting) {
    return { provider: "none", apiKey: "", baseUrl: "" };
  }

  const provider = ALLOWED_PROVIDERS.includes(setting.marketApiProvider)
    ? setting.marketApiProvider
    : "none";
  const baseUrl = String(setting.marketApiBaseUrl || "").trim();

  if (provider === "none") {
    return { provider: "none", apiKey: "", baseUrl: "" };
  }

  const enc = setting.marketApiKeyEnc;
  if (!enc || !enc.iv || !enc.authTag || !enc.encryptedData) {
    return { provider, apiKey: "", baseUrl };
  }

  try {
    const apiKey = decryptPassword({
      iv: enc.iv,
      authTag: enc.authTag,
      encryptedData: enc.encryptedData,
    });
    return { provider, apiKey, baseUrl };
  } catch (err) {
    console.error("Market API key decryption warning:", err.message);
    return { provider, apiKey: "", baseUrl };
  }
}

async function fetchFromTwelveData(symbols, apiKey) {
  const mapped = symbols.map((sym) => ({
    original: sym,
    providerSym: toTwelveDataSymbol(sym),
  }));
  const querySymbols = [...new Set(mapped.map((m) => m.providerSym))].join(",");
  const url = `https://api.twelvedata.com/price?symbol=${encodeURIComponent(
    querySymbols
  )}&apikey=${encodeURIComponent(apiKey)}`;
  const json = await httpsGetJson(url);

  const quotes = {};
  if (mapped.length === 1 && json && json.price != null) {
    const price = Number(json.price);
    if (Number.isFinite(price)) {
      quotes[mapped[0].original] = { price, source: "twelvedata" };
    }
    return quotes;
  }

  mapped.forEach(({ original, providerSym }) => {
    const entry = json && json[providerSym];
    if (entry && entry.price != null) {
      const price = Number(entry.price);
      if (Number.isFinite(price)) {
        quotes[original] = { price, source: "twelvedata" };
      }
    }
  });
  return quotes;
}

async function fetchFromFinnhub(symbols, apiKey) {
  const limited = symbols.slice(0, 6);
  const quotes = {};

  await Promise.allSettled(
    limited.map(async (sym) => {
      const finnSym = toFinnhubSymbol(sym);
      const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(
        finnSym
      )}&token=${encodeURIComponent(apiKey)}`;
      const json = await httpsGetJson(url);
      if (json && Number.isFinite(Number(json.c)) && Number(json.c) > 0) {
        quotes[sym] = { price: Number(json.c), source: "finnhub" };
      }
    })
  );

  return quotes;
}

async function fetchFromCustom(symbols, apiKey, baseUrl) {
  const check = validateCustomMarketBaseUrl(baseUrl);
  if (!check.valid) {
    return {};
  }

  const target = new URL(check.url);
  target.searchParams.set("symbols", symbols.join(","));
  target.searchParams.set("apikey", apiKey);

  const json = await httpsGetJson(target.toString());
  const quotes = {};
  const sourceObj =
    json && typeof json.quotes === "object" && json.quotes !== null
      ? json.quotes
      : json && typeof json === "object"
        ? json
        : {};

  symbols.forEach((sym) => {
    const raw = sourceObj[sym] ?? sourceObj[sym.replace("/", "")];
    const price =
      typeof raw === "object" && raw !== null ? Number(raw.price) : Number(raw);
    if (Number.isFinite(price) && price > 0) {
      quotes[sym] = { price, source: "custom" };
    }
  });

  return quotes;
}

/**
 * Fetches live market quotes with 30-second in-memory caching.
 * Never returns or leaks API keys. Never throws on upstream failure.
 */
async function getLiveQuotes(rawSymbols = []) {
  try {
    const symbols = [
      ...new Set(
        rawSymbols
          .map(normalizeSymbolForDisplay)
          .filter(Boolean)
          .slice(0, 12)
      ),
    ];

    const cfg = await loadDecryptedConfig();
    if (cfg.provider === "none" || !cfg.apiKey) {
      return {
        provider: cfg.provider,
        configured: false,
        quotes: {},
      };
    }

    if (symbols.length === 0) {
      return {
        provider: cfg.provider,
        configured: true,
        quotes: {},
      };
    }

    const cacheKey = `${cfg.provider}:${symbols.slice().sort().join(",")}`;
    const now = Date.now();
    if (
      quoteCache.cacheKey === cacheKey &&
      now - quoteCache.fetchedAt < CACHE_TTL_MS
    ) {
      return {
        provider: quoteCache.provider,
        configured: quoteCache.configured,
        quotes: quoteCache.data,
        cached: true,
      };
    }

    let quotes = {};
    if (cfg.provider === "twelvedata") {
      quotes = await fetchFromTwelveData(symbols, cfg.apiKey);
    } else if (cfg.provider === "finnhub") {
      quotes = await fetchFromFinnhub(symbols, cfg.apiKey);
    } else if (cfg.provider === "custom") {
      quotes = await fetchFromCustom(symbols, cfg.apiKey, cfg.baseUrl);
    }

    quoteCache = {
      cacheKey,
      fetchedAt: now,
      data: quotes,
      provider: cfg.provider,
      configured: true,
    };

    return {
      provider: cfg.provider,
      configured: true,
      quotes,
      cached: false,
    };
  } catch (err) {
    console.error("Market API live quotes warning:", err.message);
    return {
      provider: quoteCache.provider || "none",
      configured: Boolean(quoteCache.configured),
      quotes: {},
    };
  }
}

module.exports = {
  ALLOWED_PROVIDERS,
  validateCustomMarketBaseUrl,
  isPrivateOrBlockedHost,
  getLiveQuotes,
  invalidateMarketCache,
};
