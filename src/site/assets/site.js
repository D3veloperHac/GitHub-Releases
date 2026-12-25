// Motion for the public site. Everything also works without this file.
const topbar = document.querySelector(".topbar");
const onScroll = () => topbar?.classList.toggle("scrolled", window.scrollY > 12);
addEventListener("scroll", onScroll, { passive: true });
onScroll();

// Mark the section being read in the menu.
const links = new Map([...document.querySelectorAll(".links a")].map((link) => [link.hash.slice(1), link]));
const sections = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    links.get(entry.target.id)?.classList.toggle("current", entry.isIntersecting);
  }
}, { rootMargin: "-45% 0px -54% 0px" });
document.querySelectorAll("main section[id]").forEach((section) => sections.observe(section));

// The live channel at the top: a new post arrives every few seconds.
const feed = document.querySelector(".feed");
if (feed) {
  const list = feed.querySelector(".feed-list");
  const waiting = [...feed.querySelector("template").content.children];
  const button = feed.querySelector(".feed-toggle");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const spring = "linear(0, 0.009, 0.035 2.1%, 0.141, 0.281 6.7%, 0.723 12.9%, 0.938 16.7%, 1.017, 1.077, 1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%, 1.129 32.8%, 1.051 39.6%, 1.017 43.1%, 0.991, 0.977 51%, 0.974 53.8%, 0.975 57.1%, 0.997 69.8%, 1.003 76.9%, 1)";
  let playing = !reduced.matches;
  let visible = false;
  let timer = null;

  function arrive() {
    const post = waiting.shift();
    list.append(post);
    const height = post.offsetHeight;
    // Posts already there slide up to make room, then the new one lands.
    for (const row of list.children) {
      if (row !== post) {
        row.animate([{ transform: `translateY(${height}px)` }, { transform: "none" }], { duration: 620, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      }
    }
    post.querySelector(".post").animate([{ opacity: 0, transform: "translateY(18px) scale(0.97)" }, { opacity: 1, transform: "none" }], { duration: 520, delay: 180, fill: "backwards", easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    post.querySelector(".node").animate([{ transform: "scale(0)" }, { transform: "none" }], { duration: 900, delay: 60, fill: "backwards", easing: spring });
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
