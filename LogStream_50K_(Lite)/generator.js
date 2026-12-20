const SERVICES = ["auth", "billing", "worker", "gateway", "cache"];
const MESSAGES = [
  "request completed in 14ms",
  "token refreshed for session",
  "upstream timeout retrying",
  "pool connection recycled",
  "queue lag detected on shard-2",
  "payload validation failed",
];

let seq = 0;

export function createLogEntry() {
  seq += 1;
  const r = Math.random();
  const level = r < 0.55 ? "INFO" : r < 0.75 ? "DEBUG" : r < 0.9 ? "WARN" : "ERROR";
  const service = SERVICES[seq % SERVICES.length];
  const msg = MESSAGES[(seq * 7) % MESSAGES.length];
  const ts = new Date().toISOString().slice(11, 23);
  return {
    id: seq,
    ts,
    level,
    service,
    text: `[${ts}] [${level}] [${service}] #${seq} ${msg}`,
  };
}

export function generateInitialLogs(count = 50000) {
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = createLogEntry();
  return out;
}

export function startLogStream(onBatch, ratePerSec = 25) {
  const intervalMs = 1000 / ratePerSec;
  let buffer = [];
  let timer = setInterval(() => {
    buffer.push(createLogEntry());
    if (buffer.length >= 1) {
      const batch = buffer;
      buffer = [];
      onBatch(batch);
    }
  }, intervalMs);

  return () => {
    clearInterval(timer);
    timer = null;
  };
}