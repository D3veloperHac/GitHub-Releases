// A small Markdown renderer for TERMS.md and PRIVACY.md: headings, paragraphs,
// lists, tables, bold, italics, code and links. Everything is escaped first.

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function slug(text) {
  return text.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
}

/** Only web links, page anchors and this site's own pages. */
function safeHref(href, links) {
  if (links[href]) return links[href];
  if (/^https?:\/\//i.test(href) || /^#[\w-]+$/.test(href) || /^\/[\w\-/]*$/.test(href)) return href;
  return null;
}

function inline(text, links) {
  // Code spans first, so nothing inside them is formatted.
  const codes = [];
  let html = esc(text).replace(/`([^`]+)`/g, (_, code) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  html = html
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, href) => {
      const target = safeHref(href.replace(/&amp;/g, "&"), links);
      if (!target) return label;
      const external = /^https?:/i.test(target);
      return `<a href="${esc(target)}"${external ? ' rel="noreferrer" target="_blank"' : ""}>${label}</a>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])_([^_]+)_(?=[\s.,;:)]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])\*([^*]+)\*(?=[\s.,;:)]|$)/g, "$1<em>$2</em>");
  return html.replace(/\u0000(\d+)\u0000/g, (_, index) => codes[Number(index)]);
}

/**
 * Renders Markdown to HTML. Returns the HTML, the document's title (its first
 * "# " heading, left out of the HTML) and its "## " headings for a contents list.
 */
function renderMarkdown(source, { links = {} } = {}) {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  const headings = [];
  let title = null;
  let index = 0;

  const isBlockStart = (line) => /^(#{1,6}\s|[-*]\s|\d+\.\s|\|)/.test(line) || line.trim() === "";

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "") {
      index++;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const content = inline(heading[2].trim(), links);
      if (level === 1 && title === null) {
        title = heading[2].trim();
      } else {
        const id = slug(content);
        if (level === 2) headings.push({ id, text: heading[2].trim() });
        out.push(`<h${level} id="${id}">${content}</h${level}>`);
      }
      index++;
      continue;
    }
    if (/^[-*]\s/.test(line) || /^\d+\.\s/.test(line)) {
      const ordered = /^\d+\.\s/.test(line);
      const items = [];
      while (index < lines.length && (ordered ? /^\d+\.\s/ : /^[-*]\s/).test(lines[index])) {
        let item = lines[index].replace(/^([-*]|\d+\.)\s+/, "");
        index++;
        // Continuation lines, indented under the item.
        while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !/^\s*([-*]|\d+\.)\s/.test(lines[index])) {
          item += ` ${lines[index].trim()}`;
          index++;
        }
        items.push(`<li>${inline(item, links)}</li>`);
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }
    if (line.startsWith("|")) {
      const rows = [];
      while (index < lines.length && lines[index].startsWith("|")) {
        rows.push(lines[index]);
        index++;
      }
      const cells = (row) => row.replace(/^\||\|\s*$/g, "").split("|").map((cell) => cell.trim());
      const hasHeader = rows.length > 1 && /^\|?\s*:?-{2,}/.test(rows[1]);
      const head = hasHeader ? `<thead><tr>${cells(rows[0]).map((cell) => `<th>${inline(cell, links)}</th>`).join("")}</tr></thead>` : "";
      const body = (hasHeader ? rows.slice(2) : rows).map((row) => `<tr>${cells(row).map((cell) => `<td>${inline(cell, links)}</td>`).join("")}</tr>`).join("");
      out.push(`<div class="table-wrap"><table>${head}<tbody>${body}</tbody></table></div>`);
      continue;
    }
    const paragraph = [];
    while (index < lines.length && !isBlockStart(lines[index])) {
      paragraph.push(lines[index].trim());
      index++;
    }
    if (paragraph.length === 0) {
      // A line that looks like a block start but isn't one (such as "#hashtag").
      paragraph.push(lines[index].trim());
      index++;
    }
    out.push(`<p>${inline(paragraph.join(" "), links)}</p>`);
  }
  return { title, html: out.join("\n"), headings };
}

module.exports = { renderMarkdown, esc };
