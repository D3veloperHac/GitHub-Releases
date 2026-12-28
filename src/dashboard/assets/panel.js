// Extras for the dashboard: unsaved changes, the example post and busy
// buttons. Every form also works without this file.
import { animate, spring } from "/assets/motion.js?v=15.0.3";

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
function stampTimes() {
  const now = new Date();
  const text = clock.format(now);
  const iso = now.toISOString();
  for (const node of document.querySelectorAll(".discord-time")) {
    node.dateTime = iso;
    node.textContent = text;
  }
}
stampTimes();
setInterval(stampTimes, 15_000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) stampTimes();
});

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Whether anything in a form differs from what's saved. */
function changed(form) {
  return [...form.elements].some((field) => {
    if (field.type === "checkbox" || field.type === "radio") return field.checked !== field.defaultChecked;
    if (field.tagName === "SELECT") return [...field.options].some((option) => option.selected !== option.defaultSelected);
    return field.tagName === "INPUT" && field.value !== field.defaultValue;
  });
}

function showBar(bar, show) {
  if (bar.hidden !== show) return;
  if (show) bar.hidden = false;
  const away = "translateY(90px) scale(0.96)";
  animate(bar, show ? { opacity: [0, 1], transform: [away, "none"] } : { opacity: 0, transform: away }, still ? { duration: 0 } : { type: spring, bounce: show ? 0.3 : 0, duration: show ? 0.6 : 0.3 })
    .then(() => { bar.hidden = !bar.classList.contains("on"); });
}

for (const form of document.querySelectorAll("form[data-track]")) {
  const bar = form.querySelector(".save-bar");
  const button = form.querySelector(".side-actions .btn");
  const update = () => {
    const dirty = changed(form);
    if (button) button.disabled = !dirty;
    if (bar) {
      bar.classList.toggle("on", dirty);
      showBar(bar, dirty);
      preview(form);
    }
  };
  form.classList.toggle("tracked", Boolean(bar));
  form.addEventListener("input", update);
  form.addEventListener("reset", () => setTimeout(update));
  // Browsers can bring back earlier choices after a reload or Back.
  addEventListener("pageshow", update);
  if (bar) {
    addEventListener("beforeunload", (event) => {
      if (changed(form) && !form.dataset.sent) event.preventDefault();
    });
  }
}

/** Shows the settings being edited on the example post. */
function preview(form) {
  const box = document.querySelector(".preview");
  const { channel, ping_role: role, dm, threads, notes, title, color, digest } = form.elements;
  const fold = (name, open) => box.querySelector(`[data-on="${name}"]`)?.classList.toggle("open", open);
  const label = (select) => select.selectedOptions[0]?.textContent ?? "";
  // "#releases (announcement)" and "Server channel (#releases)" both show as "#releases".
  const place = channel.value ? label(channel).replace(/ \([^)]*\)$/, "") : label(channel).match(/\((.*)\)$/)?.[1] ?? "";
  box.querySelector("[data-channel]").textContent = dm.checked ? "Direct message" : place;
  fold("ping", Boolean(role.value) && !dm.checked);
  if (role.value) box.querySelector(".mention").textContent = label(role).replace(/ \([^)]*\)$/, "");
  fold("thread", threads.checked && !dm.checked);
  if (notes) {
    fold("notes", notes.value !== "hidden");
    fold("full", notes.value === "full");
    fold("short", notes.value === "short");
  }
  if (title) {
    const text = box.querySelector("[data-title]");
    const example = JSON.parse(text.dataset.example);
    text.textContent = title.value.trim().replace(/\{(repo|version|name)\}/g, (_, key) => example[key]) || text.dataset.usual;
  }
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.value.trim())?.[1];
  const wrap = color.closest(".color-input");
  if (hex) wrap?.style.setProperty("--swatch", `#${hex}`);
  else wrap?.style.removeProperty("--swatch");
  if (hex && box.dataset.kind !== "stars") box.style.setProperty("--color", `#${hex}`);
  else box.removeAttribute("style");
  box.querySelector("figcaption").textContent = digest?.value ? `Sent as one ${digest.value} summary.` : "Example post with your settings.";
}

// Buttons show they're working, and a double click doesn't send a form twice.
// The spinner waits a moment so a fast save doesn't flicker.
addEventListener("submit", (event) => {
  const form = event.target;
  if (form.dataset.sent) return event.preventDefault();
  form.dataset.sent = "1";
  const button = event.submitter;
  if (button) setTimeout(() => button.setAttribute("aria-busy", "true"), 280);
});
for (const link of document.querySelectorAll('a[href*="refresh=1"]')) {
  link.addEventListener("click", () => setTimeout(() => link.setAttribute("aria-busy", "true"), 280));
}
addEventListener("pageshow", () => {
  for (const form of document.forms) delete form.dataset.sent;
  for (const button of document.querySelectorAll("[aria-busy]")) button.removeAttribute("aria-busy");
});

// Repository names are checked when the field is left, and the message goes
// away as soon as the text is valid again. A failed save keeps what was typed.
const repositoryPattern = /^(?:https?:\/\/github\.com\/)?[^\s/]+\/[^\s/]+?\/?(?:\.git)?$/i;
for (const input of document.querySelectorAll('input[name="repository"]')) {
  const show = (message) => {
    input.setAttribute("aria-invalid", message ? "true" : "false");
    let note = input.parentElement.querySelector(".field-error");
    if (!message) {
      note?.remove();
      return;
    }
    if (!note) {
      note = document.createElement("small");
      note.className = "field-error";
      input.after(note);
    }
    note.textContent = message;
  };
  const check = () => {
    const value = input.value.trim();
    show(value && !repositoryPattern.test(value) ? "Use owner/name, such as nodejs/node." : "");
  };
  input.addEventListener("blur", check);
  input.addEventListener("input", () => {
    if (input.getAttribute("aria-invalid") === "true") check();
  });
}
