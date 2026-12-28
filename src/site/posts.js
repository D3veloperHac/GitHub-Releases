// Example Discord posts for the home page. They follow the layouts in
// src/bot/format.js, for a made-up repository.
const REPO = "acme/launchpad";

const commits = (lines) => lines.map(([sha, text, author]) => `<div><code>${sha}</code> ${text} <span class="dc-by">by ${author}</span></div>`).join("");

const POSTS = {
  releases: {
    ping: "@Release pings",
    title: `${REPO} v2.4.0`,
    sub: "New release, published 2 minutes ago",
    notes: "<strong>What's new</strong><ul><li>Starts twice as fast on every platform</li><li>New <code>launch --watch</code> flag</li><li>Fixed config files on Windows</li></ul>",
    buttons: ["View on GitHub", "launchpad-linux.tar.gz", "launchpad-macos.zip"],
  },
  deployments: {
    title: "Deployed to production",
    sub: "New deployment from <code>main</code> by mira",
    notes: `<strong>2 changes</strong>${commits([["9f3c1ab", "Add dark theme to the docs", "mira"], ["41de07c", "Fix mobile menu", "jonas"]])}`,
    buttons: ["Visit site", "Changes"],
  },
  tags: {
    title: `${REPO} v2.4.1-beta.1`,
    sub: "New tag at <code>c07d5e2</code>",
    buttons: ["View tag", "Source code (zip)"],
  },
  commits: {
    title: "3 new commits on main",
    sub: "Latest 1 minute ago",
    notes: commits([["b81e4f0", "Cache parsed config", "jonas"], ["2ca97d3", "Add watch mode tests", "mira"], ["e5f0b16", "Update the changelog", "mira"]]),
    buttons: ["Compare changes", "Latest commit"],
  },
  issues: {
    title: "#212 Watch mode stops after sleep",
    sub: "New issue by tomasz <code>bug</code>",
    notes: "After my laptop wakes up, saved files no longer trigger a restart.",
    buttons: ["View issue"],
  },
  pulls: {
    title: "#214 Resume watching after sleep",
    sub: "Merged pull request by jonas into <code>main</code>",
    notes: "Checks the file watcher when the system wakes up. Fixes #212.",
    buttons: ["View pull request", "Files changed"],
  },
  stars: {
    title: `${REPO} reached 1,000 stars`,
    sub: "Now at 1,003 stars",
  },
};

module.exports = { POSTS, REPO };
