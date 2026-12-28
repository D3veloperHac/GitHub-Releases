// Motion for the public site. Everything also works without this file.
import { animate, inView, spring, stagger } from "./motion.js?v=15.0.3";

// Example posts show the visitor's clock. The locale picks 12-hour or 24-hour.
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
function stampTimes(root = document) {
  const now = new Date();
  const text = clock.format(now);
  const iso = now.toISOString();
  for (const node of root.querySelectorAll(".discord-time")) {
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
const soft = { type: spring, bounce: 0.18, duration: 0.8 };

const topbar = document.querySelector(".topbar");
const onScroll = () => topbar?.classList.toggle("scrolled", window.scrollY > 12);
addEventListener("scroll", onScroll, { passive: true });
onScroll();

const menu = document.querySelector(".menu");
if (menu) {
  menu.addEventListener("click", (event) => {
    if (event.target.closest("a")) menu.open = false;
  });
  addEventListener("click", (event) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
}

// Mark the section being read in the menu.
const links = new Map([...document.querySelectorAll(".links a")].map((link) => [link.hash.slice(1), link]));
const sections = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    links.get(entry.target.id)?.classList.toggle("current", entry.isIntersecting);
  }
}, { rootMargin: "-45% 0px -54% 0px" });
document.querySelectorAll("main section[id]").forEach((section) => sections.observe(section));

// Parts come in as they're reached. Anything already on screen is left alone, so nothing flickers.
function reveal(selector, items, from, gap = 0.07) {
  for (const group of document.querySelectorAll(selector)) {
    if (still || group.getBoundingClientRect().top < innerHeight) continue;
    const parts = items ? [...group.querySelectorAll(items)] : [group];
    for (const part of parts) part.style.opacity = 0;
    inView(group, () => {
      for (const part of parts) part.style.opacity = "";
      animate(parts, { opacity: [0, 1], transform: [from, "none"] }, { ...soft, delay: stagger(gap) });
    }, { margin: "0px 0px -12% 0px" });
  }
}
reveal(".bars", ".bar", "scaleY(0)", 0.035);
reveal(".kind-list", "label", "translateX(-24px)", 0.045);
reveal(".kind-posts", null, "translateY(48px) scale(0.96)");
reveal(".options", ".option", "translateX(-24px)", 0.05);
reveal(".custom > .discord", null, "translateY(48px) scale(0.96)");
reveal(".extras", ":scope > div", "translateY(24px)");
reveal(".steps", "li", "translateY(36px)", 0.12);
reveal(".commands", "li", "translateY(14px)", 0.03);
reveal(".final", ":scope > *", "translateY(28px)", 0.09);

// The numbers count up the first time they're seen.
for (const number of still ? [] : document.querySelectorAll("[data-count]")) {
  const text = number.textContent;
  const target = Number(text.replaceAll(",", ""));
  if (!target) continue;
  inView(number, () => {
    number.style.minWidth = `${number.offsetWidth}px`;
    const start = performance.now();
    const step = (time) => {
      const progress = Math.min(1, Math.max(0, time - start) / 1100);
      number.textContent = progress === 1 ? text : Math.round(target * (1 - (1 - progress) ** 4)).toLocaleString("en-US");
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// One highlight glides between the kinds of post.
const kinds = document.querySelector(".kind-list");
if (kinds) {
  const glider = document.createElement("span");
  glider.className = "glider";
  kinds.prepend(glider);
  const move = (smooth) => {
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = kinds.querySelector("label:has(:checked)");
    const place = { transform: `translate(${offsetLeft}px, ${offsetTop}px)`, width: `${offsetWidth}px`, height: `${offsetHeight}px` };
    animate(glider, place, smooth && !still ? { type: spring, bounce: 0.22, duration: 0.55 } : { duration: 0 });
  };
  kinds.addEventListener("change", () => move(true));
  new ResizeObserver(() => move(false)).observe(kinds);
}

// The live channel at the top: a new post arrives every few seconds.
const feed = document.querySelector(".feed");
if (feed) {
  const list = feed.querySelector(".feed-list");
  const waiting = [...feed.querySelector("template").content.children];
  const button = feed.querySelector(".feed-toggle");
  let playing = !still;
  let visible = false;
  let timer = null;

  function arrive() {
    const post = waiting.shift();
    list.append(post);
    stampTimes(post);
    // Posts already there slide up to make room, then the new one lands.
    const older = [...list.children].slice(0, -1);
    if (!still) {
      animate(older, { transform: [`translateY(${post.offsetHeight}px)`, "none"] }, { type: spring, bounce: 0.12, duration: 0.75 });
      animate(post, { opacity: [0, 1], transform: ["translateY(40px) scale(0.94)", "none"] }, { type: spring, bounce: 0.25, duration: 0.75, delay: 0.1 });
    }
    if (list.children.length > 5) {
      waiting.push(list.firstElementChild);
      list.firstElementChild.remove();
    }
  }

  function update() {
    clearInterval(timer);
    timer = playing && visible && !document.hidden ? setInterval(arrive, 3600) : null;
    button.setAttribute("aria-label", playing ? "Pause the example" : "Play the example");
    button.classList.toggle("paused", !playing);
  }

  button.hidden = false;
  button.addEventListener("click", () => {
    playing = !playing;
    if (playing) arrive();
    update();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }, { threshold: 0.3 }).observe(feed);
  document.addEventListener("visibilitychange", update);
}
