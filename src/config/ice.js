export function getIceServersConfig() {
  const rawStun =
    process.env.STUN_URLS ||
    "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302";

  const stunUrls = rawStun
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);

  const iceServers = stunUrls.map((url) => ({ urls: url }));

  const rawTurn = process.env.TURN_URLS || "";
  const turnUrls = rawTurn
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  const turnUsername = (process.env.TURN_USERNAME || "").trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || "").trim();

  const turnConfigured = Boolean(
    turnUrls.length > 0 && turnUsername && turnCredential
  );

  if (turnConfigured) {
    iceServers.push({
      urls: turnUrls,
      username: turnUsername,
      credential: turnCredential,
    });
  }

  return {
    iceServers,
    turnConfigured,
  };
}
