import crypto from "node:crypto";

const DEFAULT_STUN_URLS = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:stun.cloudflare.com:3478",
];

// Short-lived in-memory cache for managed TURN REST providers (e.g. Metered / Cloudflare)
let cachedDynamicTurn = {
  expiresAt: 0,
  iceServers: [],
  provider: "none",
};

function parseIceUrlList(rawValue = "") {
  return String(rawValue)
    .split(",")
    .map((u) => u.trim())
    .filter((u) => /^(stun|stuns|turn|turns):/i.test(u));
}

function normalizeIceEntry(entry) {
  if (!entry || !entry.urls) return null;
  const rawUrls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
  const urls = rawUrls
    .map((u) => (typeof u === "string" ? u.trim() : ""))
    .filter((u) => /^(stun|stuns|turn|turns):/i.test(u));
  if (urls.length === 0) return null;

  const isTurn = urls.some((u) => /^turns?:/i.test(u));
  if (isTurn) {
    const username = typeof entry.username === "string" ? entry.username.trim() : "";
    const credential =
      typeof entry.credential === "string" ? entry.credential.trim() : "";
    if (!username || !credential) return null;
    return { urls, username, credential };
  }

  return { urls };
}

async function fetchMeteredTurnServers() {
  const domain = (process.env.METERED_TURN_DOMAIN || "").trim();
  const apiKey = (process.env.METERED_TURN_API_KEY || "").trim();
  if (!domain || !apiKey) return null;

  const now = Date.now();
  if (
    cachedDynamicTurn.provider === "metered" &&
    cachedDynamicTurn.expiresAt > now + 30_000 &&
    cachedDynamicTurn.iceServers.length > 0
  ) {
    return cachedDynamicTurn.iceServers;
  }

  const endpoint = `https://${domain.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(endpoint, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Metered TURN HTTP ${res.status}`);
    }
    const raw = await res.json();
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.iceServers) ? raw.iceServers : [];
    const normalized = list.map(normalizeIceEntry).filter(Boolean);
    const turnEntries = normalized.filter((e) =>
      e.urls.some((u) => /^turns?:/i.test(u))
    );
    if (turnEntries.length === 0) return null;

    cachedDynamicTurn = {
      expiresAt: now + 5 * 60 * 1000,
      iceServers: turnEntries,
      provider: "metered",
    };
    return turnEntries;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCloudflareTurnServers() {
  const tokenId = (process.env.CLOUDFLARE_TURN_TOKEN_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || "").trim();
  if (!tokenId || !apiToken) return null;

  const ttl = Math.max(
    60,
    Math.min(86400, Number(process.env.CLOUDFLARE_TURN_TTL) || 3600)
  );
  const now = Date.now();
  if (
    cachedDynamicTurn.provider === "cloudflare" &&
    cachedDynamicTurn.expiresAt > now + 60_000 &&
    cachedDynamicTurn.iceServers.length > 0
  ) {
    return cachedDynamicTurn.iceServers;
  }

  const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(tokenId)}/credentials/generate-ice-servers`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Cloudflare TURN HTTP ${res.status}`);
    }
    const raw = await res.json();
    const list = Array.isArray(raw?.iceServers)
      ? raw.iceServers
      : raw?.iceServers
        ? [raw.iceServers]
        : [];
    const normalized = list.map(normalizeIceEntry).filter(Boolean);
    const turnEntries = normalized.filter((e) =>
      e.urls.some((u) => /^turns?:/i.test(u))
    );
    if (turnEntries.length === 0) return null;

    cachedDynamicTurn = {
      expiresAt: now + Math.max(60_000, (ttl - 120) * 1000),
      iceServers: turnEntries,
      provider: "cloudflare",
    };
    return turnEntries;
  } finally {
    clearTimeout(timer);
  }
}

function buildSharedSecretTurnServer(userId = "mentorhub") {
  const turnUrls = parseIceUrlList(process.env.TURN_URLS || "").filter((u) =>
    /^turns?:/i.test(u)
  );
  const sharedSecret = (process.env.TURN_SHARED_SECRET || "").trim();
  if (turnUrls.length === 0 || !sharedSecret) return null;

  const ttlSeconds = Math.max(
    300,
    Math.min(86400, Number(process.env.TURN_CREDENTIAL_TTL) || 3600)
  );
  const expiryEpoch = Math.floor(Date.now() / 1000) + ttlSeconds;
  const username = `${expiryEpoch}:${String(userId || "user").replace(/:/g, "_")}`;
  const credential = crypto
    .createHmac("sha1", sharedSecret)
    .update(username)
    .digest("base64");

  return {
    urls: turnUrls,
    username,
    credential,
  };
}

function buildStaticTurnServer() {
  const turnUrls = parseIceUrlList(process.env.TURN_URLS || "").filter((u) =>
    /^turns?:/i.test(u)
  );
  const turnUsername = (process.env.TURN_USERNAME || "").trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || "").trim();
  if (turnUrls.length === 0 || !turnUsername || !turnCredential) return null;

  return {
    urls: turnUrls,
    username: turnUsername,
    credential: turnCredential,
  };
}

export async function getIceServersConfig(userId = "mentorhub") {
  const parsedStun = parseIceUrlList(process.env.STUN_URLS || "");
  const stunUrls = (parsedStun.length > 0 ? parsedStun : DEFAULT_STUN_URLS).filter(
    (u) => /^stuns?:/i.test(u)
  );
  const iceServers = stunUrls.map((url) => ({ urls: url }));

  let turnProvider = "none";
  let turnEntries = [];

  try {
    const cloudflare = await fetchCloudflareTurnServers();
    if (cloudflare && cloudflare.length > 0) {
      turnEntries = cloudflare;
      turnProvider = "cloudflare";
    }
  } catch (err) {
    console.warn("Cloudflare TURN fetch error:", err?.message || err);
  }

  if (turnEntries.length === 0) {
    try {
      const metered = await fetchMeteredTurnServers();
      if (metered && metered.length > 0) {
        turnEntries = metered;
        turnProvider = "metered";
      }
    } catch (err) {
      console.warn("Metered TURN fetch error:", err?.message || err);
    }
  }

  if (turnEntries.length === 0) {
    const shared = buildSharedSecretTurnServer(userId);
    if (shared) {
      turnEntries = [shared];
      turnProvider = "shared_secret";
    }
  }

  if (turnEntries.length === 0) {
    const stat = buildStaticTurnServer();
    if (stat) {
      turnEntries = [stat];
      turnProvider = "static";
    }
  }

  for (const entry of turnEntries) {
    iceServers.push(entry);
  }

  const rawPolicy = (process.env.WEBRTC_ICE_TRANSPORT_POLICY || "all")
    .trim()
    .toLowerCase();
  const iceTransportPolicy = rawPolicy === "relay" ? "relay" : "all";

  return {
    iceServers,
    turnConfigured: turnEntries.length > 0,
    turnProvider,
    stunCount: stunUrls.length,
    turnCount: turnEntries.length,
    iceTransportPolicy,
  };
}
