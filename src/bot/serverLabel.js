/**
 * "Server name (id)" for logs. Names are chosen by server owners, so control
 * characters, line breaks and text-direction marks are removed: otherwise a
 * name could fake extra log lines.
 */
function serverLabel(name, id) {
  const clean = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return clean ? `${clean} (${id})` : String(id);
}

module.exports = { serverLabel };
