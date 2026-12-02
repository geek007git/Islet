// Page templates for the blog. make-blog.js holds the posts and calls render().
import fs from "node:fs";
import path from "node:path";

const SITE = "https://islet.loopfound.in";
const esc = s => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const nice = d => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// strip tags and entities until none are left, so nested leftovers like "<<b>b>" cannot survive one pass
const stripAll = (s, re) => { let prev; do { prev = s; s = s.replace(re, ""); } while (s !== prev); return s; };
const slugify = s => stripAll(stripAll(s.toLowerCase(), /<[^>]*>/g), /&[a-z]+;/g).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const minutes = html => Math.max(2, Math.round(html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length / 220));

// cover art drawn in CSS: a dark card with a notch tab, the logo, a kicker and a short title
const COVERS = { Guides: ["#111114", "#fff"], "Best apps": ["#2a1a1f", "#fff"], "AI coding": ["#101a2e", "#fff"], Explainers: ["#eef0f6", "#111"] };
const cover = (p, big = false) => {
  const [bg, fg] = COVERS[p.category] || COVERS.Guides;
  return `<div class="cover${big ? " big" : ""}" style="--bg:${bg};--fg:${fg}" aria-hidden="true"><span class="tab"></span><img src="../apple-touch-icon.png" alt="" width="56" height="56"><small>${p.category}</small><b>${p.short}</b><i>islet.loopfound.in</i></div>`;
};

const CSS = `
.bwrap{width:min(1120px,100% - 32px);margin-inline:auto}
.back{display:inline-flex;gap:6px;align-items:center;color:var(--soft);text-decoration:none;font-size:15px;margin-top:36px}
.back:hover{color:var(--ink)}
.bhead h1{font-size:clamp(2.2rem,5vw,3.6rem);line-height:1.04;letter-spacing:-.035em;margin-top:18px}
.bhead p{color:var(--soft);font-size:1.1rem;margin-top:12px;max-width:60ch}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:28px 0 32px}
.chips button{font:600 15px Figtree,sans-serif;border:0;border-radius:999px;padding:10px 18px;background:rgb(255 255 255/.6);color:var(--deep);cursor:pointer}
.chips button[aria-pressed=true]{background:#000;color:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:24px;padding-bottom:80px;list-style:none;margin:0;padding-left:0}
.card{display:flex;flex-direction:column;height:100%;background:#fff;border:1px solid var(--line);border-radius:20px;overflow:hidden;text-decoration:none;color:inherit;transition:transform .2s,box-shadow .2s}
.card:hover{transform:translateY(-3px);box-shadow:0 18px 40px rgb(29 39 71/.14)}
.card .body{padding:20px 24px 26px}
.card .when{font-size:14px;color:var(--soft)}
.card h2{font-size:1.3rem;line-height:1.25;margin-top:10px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.card p{color:var(--soft);margin-top:10px;font-size:15px;line-height:1.55;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.cover{position:relative;aspect-ratio:1.9;background:var(--bg);color:var(--fg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;padding:0 20px}
.cover .tab{position:absolute;top:0;left:50%;translate:-50% 0;width:76px;height:16px;background:#000;border-radius:0 0 12px 12px}
.cover img{width:56px;height:56px;border-radius:14px;box-shadow:0 8px 24px rgb(0 0 0/.35)}
.cover small{font:600 10px Figtree,sans-serif;letter-spacing:.18em;text-transform:uppercase;opacity:.65;margin-top:6px}
.cover b{font:700 1.35rem/1.15 "Bricolage Grotesque",sans-serif;letter-spacing:-.02em}
.cover i{position:absolute;bottom:10px;font:normal 9px Figtree,sans-serif;opacity:.45}
.cover.big{border-radius:22px;margin:28px 0 8px}.cover.big img{width:84px;height:84px;border-radius:20px}
.cover.big b{font-size:clamp(1.6rem,4vw,2.6rem)}.cover.big small{font-size:12px}.cover.big .tab{width:120px;height:22px}
.crumbs{font-size:14px;color:var(--soft);margin-top:36px}.crumbs a{color:var(--soft);text-decoration:none}.crumbs a:hover{color:var(--ink)}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:64px;align-items:start;padding-bottom:80px}
.post h1{font-size:clamp(2rem,4.6vw,3.1rem);line-height:1.06;letter-spacing:-.03em;margin-top:16px}
.post .dek{color:var(--soft);font-size:1.2rem;line-height:1.5;margin-top:16px}
.post .by{font-size:14px;color:var(--soft);margin-top:16px;padding-bottom:20px;border-bottom:1px solid var(--line)}
.post .by a{color:var(--ink)}
.prose h2{font-size:1.6rem;margin:44px 0 12px;scroll-margin-top:90px}
.prose p,.prose li,.prose td{color:#2c3553;font-size:1.06rem;line-height:1.7}
.prose p+p{margin-top:14px}.prose ul,.prose ol{padding-left:1.2em;display:grid;gap:8px;margin-top:10px}
.prose a{color:var(--ink);text-decoration-thickness:1px;text-underline-offset:3px}
.prose code,.prose kbd{font:.9em ui-monospace,Consolas,monospace;background:#fff;border:1px solid var(--line);border-radius:6px;padding:1px 6px}
.prose .tbl{overflow-x:auto;margin-top:14px;border:1px solid var(--line);border-radius:14px;background:#fff}
.prose table{border-collapse:collapse;width:100%;min-width:620px}
.prose th,.prose td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line);font-size:.95rem;vertical-align:top}
.prose th{font:600 13px Figtree,sans-serif;text-transform:uppercase;letter-spacing:.06em;color:var(--soft)}
.prose tr:last-child td{border-bottom:0}
.prose .note{background:rgb(255 255 255/.6);border-radius:14px;padding:14px 18px;font-size:.95rem}
.toc{position:sticky;top:90px;font-size:14px;margin-top:150px}
.toc b{font:600 14px Figtree,sans-serif;color:var(--ink)}
.toc ol{list-style:none;padding:0;margin-top:12px;display:grid;gap:9px;counter-reset:t}
.toc li{counter-increment:t;display:grid;grid-template-columns:22px 1fr;color:var(--soft)}
.toc li::before{content:counter(t) "."}
.toc a{color:var(--soft);text-decoration:none}.toc a:hover,.toc a.on{color:var(--ink)}
.cta2{display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between;margin-top:48px;background:#000;color:#fff;border-radius:22px;padding:26px 28px}
.cta2 b{font:700 1.3rem "Bricolage Grotesque",sans-serif}.cta2 span{display:block;color:#a1a1aa;font-size:15px;margin-top:4px}
.cta2 a{background:#fff;color:#000;border-radius:999px;padding:12px 22px;text-decoration:none;font-weight:600}
.more{margin-top:56px}.more h2{font-size:1.4rem;margin-bottom:16px}
@media (max-width:900px){.layout{grid-template-columns:1fr}.toc{display:none}}
`;

const head = (title, desc, url, type, extra = "") => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Islet">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE}/og.png">
<link rel="icon" type="image/png" sizes="32x32" href="../favicon-32.png">
<link rel="apple-touch-icon" href="../apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&family=Figtree:wght@400;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="../site.css">
<link rel="stylesheet" href="../chrome.css">
<style>${CSS}</style>${extra}
</head>
<body>
<header class="top"><div class="sbar">
  <a class="brand" href="../" aria-label="Islet"><img src="../favicon-32.png" alt="" width="22" height="22">Islet</a>
  <nav aria-label="Site"><a href="../features.html">Features</a><a href="../changelog.html">Changelog</a><a href="./" aria-current="page">Blog</a><a href="../about.html">About</a><a class="get" href="../downloads.html">Get Islet</a></nav>
</div></header>
`;

const foot = `<footer class="foot"><div class="sbar">
  <div class="cols">
    <div><a class="brand" href="../"><img src="../favicon-32.png" alt="" width="22" height="22">Islet</a><p>The notch Windows never had. Free and open source, for Windows 10 and 11.</p></div>
    <div><h4>Product</h4><ul><li><a href="../features.html">Features</a></li><li><a href="../downloads.html">Download</a></li><li><a href="../changelog.html">Changelog</a></li><li><a href="./">Blog</a></li></ul></div>
    <div><h4>Project</h4><ul><li><a href="../about.html">About</a></li><li><a href="https://github.com/goprocker/Islet">GitHub</a></li><li><a href="https://github.com/goprocker/Islet/issues/new">Report a problem</a></li></ul></div>
    <div><h4>Legal</h4><ul><li><a href="../privacy.html">Privacy</a></li><li><a href="../terms.html">Terms</a></li><li><a href="https://github.com/goprocker/Islet/blob/main/LICENSE">MIT licence</a></li></ul></div>
  </div>
  <small>© 2026 Gopinath. A product by <a href="https://www.loopfound.in">LoopFound</a>, free and open source under the <a href="https://github.com/goprocker/Islet/blob/main/LICENSE">MIT licence</a>. Islet is not affiliated with Apple or Microsoft.</small>
</div></footer>
</body>
</html>
`;

const card = p => `    <li data-cat="${p.category}"><a class="card" href="${p.slug}.html">${cover(p)}<div class="body"><span class="when">${nice(p.date)} · ${minutes(p.body)} min read</span><h2>${p.title}</h2><p>${p.desc}</p></div></a></li>`;

const TOC_JS = `<script>(()=>{const l=[...document.querySelectorAll(".toc a")];const h=l.map(a=>document.getElementById(a.hash.slice(1)));if(!("IntersectionObserver"in window))return;const o=new IntersectionObserver(es=>{es.forEach(e=>{if(e.isIntersecting){l.forEach(a=>a.classList.toggle("on",a.hash==="#"+e.target.id))}})},{rootMargin:"0px 0px -70% 0px"});h.forEach(x=>x&&o.observe(x))})()</script>`;
const CHIP_JS = `<script>(()=>{const b=[...document.querySelectorAll(".chips button")];b.forEach(x=>x.onclick=()=>{b.forEach(y=>y.setAttribute("aria-pressed",y===x));const c=x.dataset.cat;document.querySelectorAll(".grid li").forEach(li=>li.hidden=c!=="All"&&li.dataset.cat!==c)})})()</script>`;

export function render(posts, dir) {
  posts = [...posts].sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || (b.updated || b.date).localeCompare(a.updated || a.date));
  for (const p of posts) {
    const url = `${SITE}/blog/${p.slug}.html`;
    const toc = [];
    const body = p.body.replace(/<h2>(.*?)<\/h2>/g, (_, t) => { const id = slugify(t); toc.push([id, t]); return `<h2 id="${id}">${t}</h2>`; });
    const ld = `\n<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "BlogPosting", headline: p.title, description: p.desc, datePublished: p.date, dateModified: p.updated || p.date, author: { "@type": "Person", name: "Gopinath R", url: `${SITE}/about.html` }, image: `${SITE}/og.png`, url })}</script>`;
    const more = posts.filter(q => q !== p).slice(0, 3).map(card).join("\n");
    const html = head(`${p.title} | Islet`, p.desc, url, "article", ld) + `<main class="bwrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="../">Home</a> / <a href="./">Blog</a> / ${p.category}</nav>
  <div class="layout">
    <article class="post">
      <h1>${p.title}</h1>
      <p class="dek">${p.desc}</p>
      <p class="by">By <a href="../about.html">Gopinath R</a>, maker of Islet · ${p.updated ? `Updated ${nice(p.updated)} · ` : ""}Published ${nice(p.date)} · ${minutes(p.body)} min read</p>
      ${cover(p, true)}
      <div class="prose">${body}</div>
      <div class="cta2"><div><b>Try Islet on your PC</b><span>Free and open source, for Windows 10 and 11.</span></div><a href="../downloads.html">Download Islet</a></div>
    </article>
    <aside class="toc" aria-label="On this page"><b>On this page</b><ol>${toc.map(([id, t]) => `<li><a href="#${id}">${t}</a></li>`).join("")}</ol></aside>
  </div>
  <section class="more"><h2>More from the blog</h2><ul class="grid">
${more}
  </ul></section>
</main>
${TOC_JS}
` + foot;
    fs.writeFileSync(path.join(dir, `${p.slug}.html`), html);
  }
  const cats = ["All", ...new Set(posts.map(p => p.category))];
  fs.writeFileSync(path.join(dir, "index.html"), head("Islet blog: Windows notch apps, guides and AI coding", "Guides and comparisons on Dynamic Island and notch apps for Windows, from the maker of Islet.", `${SITE}/blog/`, "website") + `<main class="bwrap">
  <a class="back" href="../">← Back to home</a>
  <div class="bhead"><h1>The Islet blog</h1><p>Notes on the Windows notch, Dynamic Island apps and AI coding agents, from the maker of Islet.</p></div>
  <div class="chips" role="group" aria-label="Filter posts">${cats.map((c, i) => `<button type="button" data-cat="${c}" aria-pressed="${i === 0}">${c}</button>`).join("")}</div>
  <ul class="grid">
${posts.map(card).join("\n")}
  </ul>
</main>
${CHIP_JS}
` + foot);
  console.log(`wrote ${posts.length} posts + index`);
}
