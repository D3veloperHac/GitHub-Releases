/**
 * Formats every console line with a timestamp and a level:
 *   [2026-12-19 14:02:11] [INFO]  New commit in server "Automata Devs (1564…)"
 *
 * LOG_LEVEL picks the lowest level shown: debug, info (default), warn or error.
 * Times use the host's time zone; set TZ (for example TZ=Europe/Amsterdam) to change it.
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const METHODS = { debug: "debug", log: "info", info: "info", warn: "warn", error: "error" };

function timestamp(date = new Date()) {
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** The lowest level to show, from LOG_LEVEL (read each time, so .env is respected). */
function minimumLevel(env = process.env) {
  const name = env.LOG_LEVEL?.trim().toLowerCase();
  return LEVELS[name] ?? LEVELS.info;
}

function addTimestamps(target = console, env = process.env) {
  if (target.__timestamped) {
    return;
  }
  for (const [method, level] of Object.entries(METHODS)) {
    const original = (target[method] ?? target.log).bind(target);
    const tag = `[${level.toUpperCase()}]`.padEnd(7);
    target[method] = (...args) => {
      if (LEVELS[level] >= minimumLevel(env)) {
        original(`[${timestamp()}] ${tag}`, ...args);
      }
    };
  }
  target.__timestamped = true;
}

module.exports = { addTimestamps, timestamp, minimumLevel, LEVELS };
