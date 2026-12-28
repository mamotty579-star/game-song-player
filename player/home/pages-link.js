// Read the fragment before initializing the player. It is never part of the Pages request.
const homeLink = (() => {
  const storageKey = "gsp.home.pair.v1";
  let raw = location.hash.slice(1);
  if (raw) history.replaceState(null, "", location.pathname);
  try {
    if (raw) sessionStorage.removeItem(storageKey);
    else if (performance.getEntriesByType("navigation")[0]?.type === "reload")
      raw = sessionStorage.getItem(storageKey) || "";
  } catch {}
  const match = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{4,5})\/([A-Z2-7]{26,})$/.exec(raw);
  if (!match) return null;
  const [, ip, port, pair] = match;
  const octets = ip.split(".").map(Number);
  const [a, b] = octets;
  if (octets.join(".") !== ip || octets.some(x => x > 255) || +port < 1024 || +port > 65535 ||
      !(ip === "127.0.0.1" || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))) return null;
  try { sessionStorage.setItem(storageKey, raw); } catch {}
  const host = ip + ":" + port;
  return {
    host,
    url(resource) {
      const u = new URL(resource, "http://" + host + "/");
      if (u.origin !== "http://" + host) throw Error("接続先が異なります");
      u.searchParams.set("pair", pair);
      return u.href;
    }
  };
})();
