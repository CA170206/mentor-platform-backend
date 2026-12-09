import { prisma } from "../config/prisma.js";
import { getIceServersConfig } from "../config/ice.js";
import { LANGUAGE_BY_KEY, SUPPORTED_LANGUAGES } from "../config/languages.js";

const MAX_SOURCE_CHARS = 65536;
const MAX_STDIN_CHARS = 16384;
const MAX_OUTPUT_CHARS = 32768;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 12;

const executionRateBuckets = new Map();
let cachedProviderLanguages = null;
let cachedProviderAt = 0;
const PROVIDER_CACHE_TTL_MS = 5 * 60 * 1000;

function getJudge0BaseUrl() {
  return (process.env.JUDGE0_API_URL || "https://ce.judge0.com").replace(
    /\/+$/,
    ""
  );
}

function getJudge0Headers() {
  const headers = {
    "Content-Type": "application/json",
  };
  if (process.env.JUDGE0_RAPIDAPI_HOST) {
    headers["X-RapidAPI-Host"] = process.env.JUDGE0_RAPIDAPI_HOST.trim();
  }
  if (process.env.JUDGE0_API_KEY) {
    if (process.env.JUDGE0_RAPIDAPI_HOST) {
      headers["X-RapidAPI-Key"] = process.env.JUDGE0_API_KEY.trim();
    } else {
      headers["X-Auth-Token"] = process.env.JUDGE0_API_KEY.trim();
    }
  }
  return headers;
}

function decodeBase64(val) {
  if (!val || typeof val !== "string") return "";
  try {
    return Buffer.from(val, "base64").toString("utf8");
  } catch {
    return val;
  }
}

function encodeBase64(val) {
  return Buffer.from(val || "", "utf8").toString("base64");
}

function truncateOutput(str) {
  if (!str) return "";
  if (str.length <= MAX_OUTPUT_CHARS) return str;
  return `${str.slice(0, MAX_OUTPUT_CHARS)}\n\n... [output truncated at ${MAX_OUTPUT_CHARS} characters]`;
}

async function fetchProviderLanguages() {
  const now = Date.now();
  if (
    cachedProviderLanguages &&
    now - cachedProviderAt < PROVIDER_CACHE_TTL_MS
  ) {
    return {
      languages: cachedProviderLanguages,
      providerReachable: true,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${getJudge0BaseUrl()}/languages`, {
      headers: getJudge0Headers(),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Provider returned HTTP ${res.status}`);
    }
    const list = await res.json();
    if (!Array.isArray(list)) {
      throw new Error("Invalid language catalog format from provider.");
    }
    cachedProviderLanguages = list;
    cachedProviderAt = now;
    return { languages: list, providerReachable: true };
  } catch (err) {
    console.warn("fetchProviderLanguages error:", err.message);
    return {
      languages: cachedProviderLanguages || [],
      providerReachable: Boolean(cachedProviderLanguages),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function resolveLanguagesWithProvider(providerList, providerReachable) {
  const byId = new Map(providerList.map((item) => [item.id, item]));

  return SUPPORTED_LANGUAGES.map((lang) => {
    let matched = byId.get(lang.judge0Id);
    if (!matched && Array.isArray(lang.fallbackJudge0Ids)) {
      for (const fallbackId of lang.fallbackJudge0Ids) {
        if (byId.has(fallbackId)) {
          matched = byId.get(fallbackId);
          break;
        }
      }
    }
    if (!matched && lang.nameMatch) {
      matched = providerList.find((item) => lang.nameMatch.test(item.name));
    }

    return {
      key: lang.key,
      name: lang.name,
      extension: lang.extension,
      monacoLanguage: lang.monacoLanguage,
      defaultCode: lang.defaultCode,
      available: providerReachable ? Boolean(matched) : false,
      providerLanguageId: matched ? matched.id : null,
      providerLanguageName: matched ? matched.name : null,
    };
  });
}

function checkRateLimit(userId) {
  const now = Date.now();
  const recent = (executionRateBuckets.get(userId) || []).filter(
    (ts) => now - ts < RATE_WINDOW_MS
  );
  if (recent.length >= RATE_MAX_REQUESTS) {
    const retryAfterSec = Math.ceil(
      (RATE_WINDOW_MS - (now - recent[0])) / 1000
    );
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  executionRateBuckets.set(userId, recent);
  return { allowed: true, retryAfterSec: 0 };
}

function mapJudge0Status(statusId) {
  if (statusId === 3) return "Accepted";
  if (statusId === 5) return "Time Limit Exceeded";
  if (statusId === 6) return "Compilation Error";
  if (statusId >= 7 && statusId <= 12) return "Runtime Error";
  return "Failed";
}

// GET /api/execution/languages
export const getSupportedLanguages = async (req, res) => {
  try {
    const { languages: providerList, providerReachable } =
      await fetchProviderLanguages();
    const resolved = resolveLanguagesWithProvider(
      providerList,
      providerReachable
    );

    return res.status(200).json({
      success: true,
      providerReachable,
      provider: "Judge0 Sandbox",
      languages: resolved,
    });
  } catch (error) {
    console.error("getSupportedLanguages error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to verify code execution languages.",
    });
  }
};

// GET /api/sessions/:id/ice-servers
export const getSessionIceServers = async (req, res) => {
  try {
    const session = await prisma.session.findUnique({
      where: { id: req.params.id },
      select: { id: true, mentorId: true, studentId: true },
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found.",
      });
    }

    const userId = req.user.userId;
    if (session.mentorId !== userId && session.studentId !== userId) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access to session WebRTC configuration.",
      });
    }

    const config = await getIceServersConfig(userId);
    return res.status(200).json({
      success: true,
      ...config,
    });
  } catch (error) {
    console.error("getSessionIceServers error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load WebRTC ICE server configuration.",
    });
  }
};

// POST /api/sessions/:id/execute
export const executeSessionCode = async (req, res) => {
  try {
    const userId = req.user.userId;
    const session = await prisma.session.findUnique({
      where: { id: req.params.id },
      select: { id: true, mentorId: true, studentId: true, status: true },
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found.",
      });
    }

    if (session.mentorId !== userId && session.studentId !== userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to execute code in this session.",
      });
    }

    const rate = checkRateLimit(userId);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        message: `Execution rate limit reached. Try again in ${rate.retryAfterSec}s.`,
      });
    }

    const { language, code, stdin } = req.body || {};

    if (typeof language !== "string" || !LANGUAGE_BY_KEY.has(language.trim())) {
      return res.status(400).json({
        success: false,
        message: "Unsupported or invalid programming language.",
      });
    }

    if (typeof code !== "string" || !code.trim()) {
      return res.status(400).json({
        success: false,
        message: "Source code cannot be empty.",
      });
    }

    if (code.length > MAX_SOURCE_CHARS) {
      return res.status(400).json({
        success: false,
        message: `Source code exceeds the ${MAX_SOURCE_CHARS} character limit.`,
      });
    }

    const cleanStdin = typeof stdin === "string" ? stdin : "";
    if (cleanStdin.length > MAX_STDIN_CHARS) {
      return res.status(400).json({
        success: false,
        message: `Standard input exceeds the ${MAX_STDIN_CHARS} character limit.`,
      });
    }

    const { languages: providerList, providerReachable } =
      await fetchProviderLanguages();

    if (!providerReachable) {
      return res.status(503).json({
        success: false,
        message:
          "External sandbox execution service is currently unreachable. Verify JUDGE0_API_URL and credentials.",
      });
    }

    const resolvedList = resolveLanguagesWithProvider(
      providerList,
      providerReachable
    );
    const resolvedLang = resolvedList.find((l) => l.key === language.trim());

    if (!resolvedLang || !resolvedLang.available || !resolvedLang.providerLanguageId) {
      return res.status(400).json({
        success: false,
        message: `${
          resolvedLang?.name || language
        } is not available on the configured execution provider.`,
      });
    }

    const timeoutMs = Number(process.env.JUDGE0_TIMEOUT_MS || 15000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const submissionPayload = {
        language_id: resolvedLang.providerLanguageId,
        source_code: encodeBase64(code),
        stdin: encodeBase64(cleanStdin),
        cpu_time_limit: 5,
        wall_time_limit: 10,
        memory_limit: 262144,
        max_file_size: 2048,
      };

      const submitRes = await fetch(
        `${getJudge0BaseUrl()}/submissions?base64_encoded=true&wait=true`,
        {
          method: "POST",
          headers: getJudge0Headers(),
          body: JSON.stringify(submissionPayload),
          signal: controller.signal,
        }
      );

      if (!submitRes.ok) {
        const errText = await submitRes.text().catch(() => "");
        return res.status(502).json({
          success: false,
          message: `Execution provider error (HTTP ${submitRes.status})${
            errText ? `: ${errText.slice(0, 160)}` : ""
          }`,
        });
      }

      let submissionResult = await submitRes.json();

      // Poll if provider queued/processing
      if (
        submissionResult?.token &&
        (submissionResult.status?.id === 1 || submissionResult.status?.id === 2)
      ) {
        for (let attempt = 0; attempt < 12; attempt++) {
          await new Promise((r) => setTimeout(r, 900));
          const pollRes = await fetch(
            `${getJudge0BaseUrl()}/submissions/${encodeURIComponent(
              submissionResult.token
            )}?base64_encoded=true`,
            {
              headers: getJudge0Headers(),
              signal: controller.signal,
            }
          );
          if (pollRes.ok) {
            submissionResult = await pollRes.json();
            if (
              submissionResult.status?.id !== 1 &&
              submissionResult.status?.id !== 2
            ) {
              break;
            }
          }
        }
      }

      const statusId = submissionResult?.status?.id ?? 13;
      const mappedStatus = mapJudge0Status(statusId);

      const stdout = truncateOutput(decodeBase64(submissionResult.stdout));
      const stderr = truncateOutput(decodeBase64(submissionResult.stderr));
      const compileOutput = truncateOutput(
        decodeBase64(submissionResult.compile_output)
      );
      const message = decodeBase64(submissionResult.message);

      return res.status(200).json({
        success: true,
        execution: {
          status: mappedStatus,
          providerStatus:
            submissionResult?.status?.description || mappedStatus,
          language: resolvedLang.key,
          languageName: resolvedLang.providerLanguageName || resolvedLang.name,
          stdout,
          stderr,
          compileOutput,
          message: message || null,
          time: submissionResult.time ? `${submissionResult.time}s` : null,
          memory:
            typeof submissionResult.memory === "number"
              ? `${submissionResult.memory} KB`
              : null,
          exitCode:
            typeof submissionResult.exit_code === "number"
              ? submissionResult.exit_code
              : null,
        },
      });
    } catch (err) {
      if (err.name === "AbortError") {
        return res.status(504).json({
          success: false,
          message: "Code execution timed out waiting for the sandbox provider.",
        });
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    console.error("executeSessionCode error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to execute code in sandbox provider.",
    });
  }
};
