/**
 * Formats every console line with a timestamp and a level:
 *   [2026-12-19 14:02:11] [INFO]  New commit in server "Automata Devs (1564…)"
 *
 * LOG_LEVEL picks the lowest level shown: all (everything, including every
 * GitHub request, command and Discord gateway event), debug, info (default),
 * warn or error.
 * Times use the host's time zone; set TZ (for example TZ=Europe/Amsterdam) to change it.
 */
const LEVELS = { all: 0, trace: 0, debug: 10, info: 20, warn: 30, error: 40 };
const METHODS = { trace: "trace", debug: "debug", log: "info", info: "info", warn: "warn", error: "error" };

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

// The latest log lines, for the dashboard's live log view.
const RECENT_LIMIT = 1000;
const recent = [];
let nextLogId = 1;

function describe(arg) {
  if (arg instanceof Error) {
    return arg.stack ?? arg.message;
  }
  if (typeof arg === "string") {
    return arg;
  }
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function remember(level, args) {
  recent.push({ id: nextLogId++, at: Date.now(), level, text: args.map(describe).join(" ").slice(0, 4000) });
  if (recent.length > RECENT_LIMIT) {
    recent.splice(0, recent.length - RECENT_LIMIT);
  }
}

/** Log lines shown since start (up to the last 1,000), newer than `afterId`. */
function recentLogs(afterId = 0) {
  return recent.filter((line) => line.id > afterId);
}

function addTimestamps(target = console, env = process.env) {
  if (target.__timestamped) {
    return;
  }
  target.__write = target.log.bind(target);
  for (const [method, level] of Object.entries(METHODS)) {
    const original = (target[method] ?? target.log).bind(target);
    const tag = `[${level.toUpperCase()}]`.padEnd(7);
    if (method === "trace") {
      // console.trace prints a stack trace; use it as a plain line instead.
      target.trace = (...args) => {
        if (LEVELS.trace >= minimumLevel(env)) {
          target.__write(`[${timestamp()}] ${tag}`, ...args);
          remember("trace", args);
        }
      };
      continue;
    }
    target[method] = (...args) => {
      if (LEVELS[level] >= minimumLevel(env)) {
        original(`[${timestamp()}] ${tag}`, ...args);
        remember(level, args);
      }
    };
  }
  target.__timestamped = true;
}

/** True when LOG_LEVEL=all, so callers can skip building costly trace lines. */
function tracing(env = process.env) {
  return minimumLevel(env) === LEVELS.all;
}

module.exports = { recentLogs, tracing, addTimestamps, timestamp, minimumLevel, LEVELS };
