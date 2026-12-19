/**
 * Puts a timestamp in front of every console line:
 *   [2026-12-19 14:02:11] New commit in server "Automata Devs (1564…)"
 * Uses the host's time zone; set TZ (for example TZ=Europe/Amsterdam) to change it.
 */
function timestamp(date = new Date()) {
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function addTimestamps(target = console) {
  if (target.__timestamped) {
    return;
  }
  for (const method of ["log", "info", "warn", "error"]) {
    const original = target[method].bind(target);
    target[method] = (...args) => original(`[${timestamp()}]`, ...args);
  }
  target.__timestamped = true;
}

module.exports = { addTimestamps, timestamp };
