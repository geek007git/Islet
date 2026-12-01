// the site build (Vercel runs `node build.js`): copies every deployed file into public/ and bakes stats.json.
// Plain Node so it works the same on Vercel, in CI and in `vercel dev` on Windows. Every deployed file goes in FILES.
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const FILES = ["index.html", "features.html", "changelog.html", "about.html", "site.css", "chrome.css", "shots", "downloads.html", "privacy.html", "terms.html", "blackhole.js", "stats.js", "robots.txt", "sitemap.xml", "demo-loop.mp3", "islet-film.mp4", "islet-film-poster.jpg", "open.png", "favicon-32.png", "apple-touch-icon.png", "gopinath.jpg"];

fs.mkdirSync("public", { recursive: true });
execFileSync(process.execPath, ["build-stats.js"], { stdio: "inherit" });
for (const f of FILES) fs.cpSync(f, `public/${f}`, { recursive: true });
console.log(`copied ${FILES.length} entries to public/`);
