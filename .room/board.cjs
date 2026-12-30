"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const output = ".room/board.html";
const catalogs = [
  { kind: "rules", name: "Правила", label: "правил" },
  { kind: "docs", name: "Документация", label: "документации" },
].map(item => ({ ...item, inventory: `.room/${item.kind}-sources.md`, index: `.room/${item.kind}-index.md` }));
const reserved = new Set(catalogs.flatMap(({ inventory, index }) => [inventory, index]));
const tasks = "management/tasks";
const states = new Map([
  ["TODO", "К выполнению"], ["IN_PROGRESS", "В работе"],
  ["REVIEW", "На проверке"], ["DONE", "Готово"],
]);
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const html = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function directory(name) {
  const entry = stat(name);
  if (!entry) return false;
  if (!entry.isDirectory()) throw Error("Ожидался каталог без ссылок — " + name);
  return true;
}

function read(file, raw = false) {
  const info = stat(file);
  if (!info?.isFile() || info.nlink !== 1) throw Error("Ожидался обычный файл без ссылок — " + file);
  const bytes = fs.readFileSync(file);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes) || text.includes("\0")) throw Error("Нужен UTF-8 — " + file);
  return raw ? text : text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
}

function cards() {
  if (!directory("management") || !directory(tasks)) return [];
  return fs.readdirSync(tasks)
    .filter(name => /^(?:TASK|ROOM)-\d{3,}\.md$/.test(name))
    .sort((a, b) => a.localeCompare(b, "ru", { numeric: true }))
    .map(name => {
      const id = name.slice(0, -3);
      const text = read(tasks + "/" + name);
      const head = text.split(/^## /m, 1)[0];
      const heading = head.match(/^# (.+)$/m)?.[1].trim() ?? "";
      const title = heading.replace(new RegExp("^" + id + "\\s*[—–-]?\\s*"), "") || "Без заголовка";
      const fields = new Map();
      for (const [, label, value] of head.matchAll(/^-\s+\*\*(.+?)\*\*[ \t]*[—–:-][ \t]*(.*)$/gm)) {
        if (!fields.has(label)) fields.set(label, value.trim());
      }
      const state = fields.get("Состояние")?.replace(/^`(.+)`$/, "$1") ?? "";
      const owner = fields.get("Исполнитель") || "Не указан";
      const priority = fields.get("Приоритет и зависимости") || "";
      const reserve = fields.get("Резерв") || "";
      const extra = head.replace(/^# .+\n?/, "").replace(/^-\s*\*\*(Состояние|Исполнитель|Приоритет и зависимости|Резерв)\*\*[ \t]*[—–:-].*$/gm, "");
      const body = extra + text.slice(head.length);
      return { id, title, state, owner, priority, reserve, body: body.trim() };
    });
}

// Для оглавления и HTML один проход по заголовкам. Всё внутри ограждения — пример.
function sections(file, warnings, docs) {
  const lines = read(file).split("\n");
  const result = [], titles = new Set();
  const warn = (line, reason) => warnings.push(`${file}:${line} — ${reason}`);
  let heading, fence, name;
  function finish(end) {
    const body = lines.slice(heading?.line || 0, end).join("\n").trimEnd();
    if (!heading) {
      if (!body.trim()) return;
      if (docs) result.push({ title: "Начало документа", body, line: 1, end: body.split("\n").length });
      else warn(1, "текст до первого заголовка пропущен");
    } else if (body.trim()) {
      if (titles.has(heading.title)) warn(heading.line, "повтор заголовка, сверьтесь с номером строки");
      titles.add(heading.title);
      result.push({ ...heading, body, end: heading.line + body.split("\n").length });
    } else if (heading.level === 2) warn(heading.line, "пустой раздел");
  }
  lines.forEach((line, i) => {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (mark?.[1].startsWith(fence.mark) && !mark[2].trim()) fence = null;
    } else if (file === "AGENTS.md" && (line === "<!-- room:start -->" || line === "<!-- room:end -->")) {
      lines[i] = ""; // Не включаем метки установки в текст, сохраняем номера строк.
    } else if (mark) {
      fence = { mark: mark[1], line: i + 1 };
    } else {
      const match = line.match(/^ {0,3}(#{1,2})(?:[ \t]+(.*)|$)/);
      if (!match) return;
      finish(i);
      const title = match[2]?.replace(/[ \t]+#+\s*$/, "").trim();
      if (!title) warn(i + 1, "заголовок без названия");
      heading = { title: title || "Без названия", line: i + 1, level: match[1].length };
      if (heading.level === 1 && !name) name = heading.title;
    }
  });
  finish(lines.length);
  if (fence) warn(fence.line, "не закрыт блок кода");
  if (!result.length) warn(1, "нет разделов с текстом");
  if (docs && result[0]?.level === 1 && result[0].title === name) result[0].label = "Введение";
  return { file, name: name || path.posix.basename(file), entries: result };
}

function catalog({ kind, inventory }) {
  if (!stat(inventory)) return;
  const docs = kind === "docs";
  const files = [], warnings = [], seen = new Set();
  function add(file) {
    const key = process.platform === "win32" ? file.toLowerCase() : file;
    if (seen.has(key) || reserved.has(key)) return;
    seen.add(key);
    try {
      const source = sections(file, warnings, docs);
      if (source.entries.length) files.push(source);
    } catch (error) { warnings.push(error.message); }
  }
  // Папки документации задают целые темы. Для правил берём только соседние файлы.
  function scan(dir) {
    let found = false;
    for (const name of fs.readdirSync(dir).sort()) {
      if (/^\.git$/i.test(name)) continue;
      const file = dir + name;
      try {
        if (/[\\:%?#\x00-\x1f]|[. ]$/.test(name)) throw Error("неверный путь");
        const info = stat(file);
        if (info?.isSymbolicLink()) throw Error("ссылка пропущена");
        if (docs && info?.isDirectory()) {
          if (scan(file + "/")) found = true;
        } else if (/\.md$/i.test(name)) {
          found = true;
          add(file);
        }
      } catch (error) { warnings.push(file + " — " + error.message); }
    }
    return found;
  }
  function collect(raw) {
    const parts = raw.split("/");
    const name = parts.pop();
    if ((name && !/\.md$/i.test(name)) || parts.some(part => !part || /[. ]$|^\.git$/i.test(part))
        || /[\\:%?#\x00-\x1f]/.test(raw)) throw Error("неверный путь");
    let dir = "";
    for (const part of parts) {
      dir += part;
      if (!directory(dir)) throw Error("нет каталога " + dir);
      dir += "/";
    }
    if (name) add(raw);
    else if (!scan(dir)) throw Error("нет файлов Markdown");
  }
  let accessible = false;
  try {
    const list = read(inventory);
    accessible = true;
    list.split("\n").forEach((line, i) => {
      if (!line.trim() || /^# /.test(line)) return;
      try {
        if (!line.startsWith("- ") || !line.slice(2).trim()) throw Error("ожидалась строка «- путь»");
        collect(line.slice(2).trim());
      } catch (error) { warnings.push(`${inventory}:${i + 1} — ${line} · ${error.message}`); }
    });
  } catch (error) { warnings.push(error.message); }
  if (!files.length && !warnings.length) warnings.push(inventory + " — список пуст");
  return { files, warnings, accessible };
}

function renderIndex({ kind, label }, { files, warnings }) {
  const safe = text => text.replace(/[\\<>\[\]`]/g, "\\$&");
  const rows = ["# Индекс " + label + " Room"];
  if (warnings.length) rows.push("> Обзор неполный. Проверьте замечания на доске.");
  for (const { file, name, entries } of files) {
    const header = "## " + safe(file) + (kind === "docs" ? "\n\n" + safe(name) + "\n" : "");
    rows.push(header + "\n" + entries.map(entry => "- " + safe(entry.label || entry.title)).join("\n"));
  }
  return rows.join("\n\n") + "\n";
}

// Публикуем только локальные Markdown-файлы. Сначала разбираем путь,
// затем проверяем каждый каталог и собираем URL заново из проверенных частей.
function destination(raw, base) {
  const [file, fragment = ""] = raw.split("#", 2);
  let name, anchor;
  try {
    name = decodeURIComponent(file);
    anchor = encodeURIComponent(decodeURIComponent(fragment));
  } catch { return; }
  if (name.startsWith("/") || /[\\:%?#\x00-\x1f]/.test(name)) return;
  const target = path.posix.normalize(base + "/" + name);
  if (target.startsWith("../")) return;
  const parts = target.split("/");
  if (parts.some(part => /[. ]$|^\.git$/i.test(part))) return;
  // Путь к исходнику оставляем текстом, такой файл может отсутствовать в снимке.
  if (!name.endsWith(".md")) return /\.[a-z0-9]+$/i.test(target) ? { source: true } : undefined;
  let current = "";
  try {
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part);
      if (!stat(current)?.isDirectory()) return;
    }
    const entry = stat(target);
    if (!entry?.isFile() || entry.nlink !== 1) return;
  } catch { return; }
  return {
    id: target.match(/^management\/tasks\/((?:TASK|ROOM)-\d{3,})\.md$/)?.[1],
    href: "../" + parts.map(encodeURIComponent).join("/") + (anchor ? "#" + anchor : ""),
  };
}

function taskLink(id, label) {
  return `<a href="#${id}" data-task="${id}">${html(label)}</a>`;
}

// Разметка из файлов никогда не подставляется в HTML без экранирования.
function formatter(file, { ids, id, warn, docs }) {
  const base = path.posix.dirname(file);
  return function inline(line) {
    const tokens = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\n]*)\)|\b((?:TASK|ROOM)-\d{3,})\b|\*\*([^*\n]+)\*\*/g;
    let result = "", start = 0;
    for (const match of line.matchAll(tokens)) {
      const [token, code, label, url, other, bold] = match;
      result += html(line.slice(start, match.index));
      if (code) result += `<code>${html(code)}</code>`;
      else if (bold) result += `<strong>${html(bold)}</strong>`;
      else if (other) result += ids?.has(other) && other !== id ? taskLink(other, other) : other;
      else if (docs && /^https?:\/\//i.test(url)) result += `${html(label)} (${html(url)})`;
      else {
        const to = destination(url.startsWith("#") ? path.posix.basename(file) + url : url, base);
        if (!to) {
          warn?.();
          result += `<span class="warning">${html(label)} (ссылка недоступна — ${html(url)})</span>`;
        } else if (to.source) result += `${html(label)} (<code>${html(url)}</code>)`;
        else if (ids?.has(to.id) && !url.includes("#")) result += taskLink(to.id, label);
        else result += `<a href="${html(to.href)}" target="_blank" rel="noopener noreferrer">${html(label)} ↗</a>`;
      }
      start = match.index + token.length;
    }
    return result + html(line.slice(start));
  };
}

function renderCard(card, ids) {
  const { id, title, state, owner, priority, reserve, body } = card;
  const active = state === "IN_PROGRESS" || state === "REVIEW";
  let broken = 0;
  const inline = formatter(tasks + "/" + id + ".md", { ids, id, warn: () => broken++ });

  const details = `<dl>
    <dt>Исполнитель</dt><dd>${inline(owner)}</dd>
    <dt>Приоритет и зависимости</dt><dd>${inline(priority) || "Не указаны"}</dd>
    <dt>Резерв${active ? "" : " · не действует"}</dt><dd>${inline(reserve) || "Не указан. См. границы в карточке."}</dd>
  </dl>` + body.split("\n").map(line => line.startsWith("## ")
    ? `<h3>${inline(line.slice(3))}</h3>` : `<div class="line">${inline(line)}</div>`).join("");
  const message = states.has(state) ? "" : "Неизвестное состояние — " + (state || "не указано");
  const hint = priority.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replaceAll("`", "");
  return `<article data-owner="${html(owner)}">
    <button class="card" type="button" aria-haspopup="dialog" aria-controls="${id}">
      <span class="key">${id}<span aria-hidden="true">↗</span></span>
      <strong>${html(title)}</strong>
      ${message ? `<span class="warning">${html(message)}</span>` : ""}
      ${hint ? `<span class="hint">${html(hint)}</span>` : ""}
      ${active ? `<span class="reserve">Резерв · ${html(reserve || "см. границы")}</span>` : ""}
      ${broken ? `<span class="warning">Недоступных ссылок · ${broken}</span>` : ""}
      <span class="owner">${html(owner)}</span>
    </button>
    <dialog id="${id}" aria-labelledby="title-${id}">
      <div class="bar"><span class="key">${id} · ${html(states.get(state) || message)}</span>
        <form method="dialog"><button class="close" aria-label="Закрыть" autofocus>×</button></form>
      </div>
      <div class="copy">
        <h2 id="title-${id}">${html(title)}</h2>
        <a href="../${tasks}/${id}.md" target="_blank" rel="noopener noreferrer">Открыть Markdown ↗</a>
        ${details}
      </div>
    </dialog>
  </article>`;
}

function sectionText(file, body, docs) {
  const inline = formatter(file, { docs });
  const lines = body.split("\n");
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      const start = i;
      const end = new RegExp("^ {0,3}" + fence[1] + "+\\s*$");
      while (++i < lines.length && !end.test(lines[i])) {}
      rows.push(`<pre>${html(lines.slice(start, i + 1).join("\n"))}</pre>`);
    } else if (line.startsWith("|") && /^\|[ |:-]+\|$/.test(lines[i + 1])) {
      const cells = (row, tag) => "<tr>" + row.trim().slice(1).replace(/\|$/, "").split("|").map(value =>
        `<${tag}>${inline(value.trim())}</${tag}>`).join("") + "</tr>";
      rows.push('<div class="table"><table>', cells(line, "th"));
      i++;
      while (lines[i + 1]?.startsWith("|")) rows.push(cells(lines[++i], "td"));
      rows.push("</table></div>");
    } else if (/^#{3,6} /.test(line)) rows.push(`<h3>${inline(line.replace(/^#+ /, ""))}</h3>`);
    else rows.push(`<p>${inline(line)}</p>`);
  }
  return rows.join("\n");
}

function catalogPanel({ kind, name: tab, label, inventory, index, data: { files, warnings, accessible } }) {
  const docs = kind === "docs";
  const prefix = docs ? "docs" : "rule";
  const pages = [];
  const groups = files.map(({ file, name, entries }) => {
    const pathLink = "../" + file.split("/").map(encodeURIComponent).join("/");
    const options = entries.map(({ title, label, line, end, body, level }) => {
      const id = (docs ? "doc-part-" : "part-") + pages.length;
      const anchor = title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/\s+/g, "-");
      const href = html(pathLink) + (level && anchor ? "#" + encodeURIComponent(anchor) : "");
      pages.push(`<section class="reading" hidden id="${id}" aria-labelledby="${id}-title">
        <div class="origin"><a href="${href}" target="_blank" rel="noopener noreferrer">${html(file)} ↗</a>
          <span>Строки ${line}–${end}</span></div>
        ${docs && title !== name ? `<div class="doc-title">${html(name)}</div>` : ""}
        <h2 id="${id}-title">${html(title)}</h2>${sectionText(file, body, docs)}
      </section>`);
      return `<button type="button" aria-controls="${id}">${html(label || title)}</button>`;
    });
    if (docs) return `<details class="source"><summary>${html(name)}<span>${html(file)}</span></summary>${options.join("\n")}</details>`;
    return `<div class="source"><h2>${html(file)}</h2>${options.join("\n")}</div>`;
  });
  return `<div id="${prefix}-panel" hidden>
    <div class="progress"><h1>${tab}</h1>
      <div class="total">Файлов <b>${files.length}</b> · Разделов <b id="${docs ? "docs-matches" : "matches"}" aria-live="polite">${pages.length}</b> из ${pages.length}</div>
    </div>
    ${warnings.length ? `<div class="problems"><b>Проверьте источники</b>${warnings.map(message => `<div>${html(message)}</div>`).join("")}</div>` : ""}
    ${pages.length ? `<div class="reader">
      <div class="outline">
        <input id="${prefix}-search" type="search" aria-label="Поиск по ${docs ? "документации" : "правилам"}" placeholder="Поиск по тексту, заголовку или пути">
        <div class="sources">${groups.join("\n")}</div>
      </div>
      <div><p class="message" id="no-${prefix}" hidden>Ничего не найдено. Измените запрос.</p>
        ${pages.join("\n")}</div>
    </div>` : ""}
    <footer><span>${accessible ? `<a href="${path.basename(inventory)}" target="_blank" rel="noopener noreferrer">Источники ↗</a> · ` : ""}<a href="${path.basename(index)}" target="_blank" rel="noopener noreferrer">Индекс ${label} ↗</a></span>
      <span>После правок запустите <code>node .room/board.cjs</code> и обновите страницу.</span></footer>
  </div>`;
}

// Этот код встраивается в снимок без данных проекта.
function browser() {
  const find = id => document.getElementById(id);
  const filters = find("filters");
  const lanes = document.querySelectorAll("[data-state]");
  function filter() {
    const query = find("query").value.trim().toLowerCase();
    const owner = find("owner").value;
    const state = find("state").value;
    const exact = find(query.toUpperCase())?.closest("dialog");
    let visible = 0;
    for (const lane of lanes) {
      let count = 0;
      for (const article of lane.querySelectorAll("article")) {
        const button = article.querySelector(".card");
        const match = (!owner || article.dataset.owner === owner)
          && (!state || lane.dataset.state === state)
          && (exact ? button.getAttribute("aria-controls") === exact.id : article.textContent.toLowerCase().includes(query));
        button.hidden = !match;
        if (match) count++;
      }
      lane.querySelector(".count").textContent = count;
      lane.querySelector(".empty").hidden = count > 0;
      visible += count;
    }
    find("visible").textContent = visible;
    find("nothing").hidden = visible > 0 || !(query || owner || state);
  }
  filters.addEventListener("input", filter);
  filters.addEventListener("submit", event => event.preventDefault());
  filters.addEventListener("reset", () => setTimeout(filter, 0));
  filter();

  document.addEventListener("click", event => {
    const link = event.target.closest("[data-task], .card");
    if (!link) return;
    event.preventDefault();
    const dialog = find(link.dataset.task || link.getAttribute("aria-controls"));
    link.closest("dialog")?.close();
    dialog.showModal();
    dialog.scrollTop = 0;
  });

  const tabs = document.querySelectorAll("nav a");
  if (!tabs.length) return;
  function navigate() {
    const active = [...tabs].find(link => link.hash === location.hash) || tabs[0];
    for (const link of tabs) {
      link.setAttribute("aria-current", String(link === active));
      find(link.getAttribute("aria-controls")).hidden = link !== active;
    }
  }
  window.addEventListener("hashchange", navigate);
  navigate();
  for (const reader of document.querySelectorAll(".reader")) {
    const search = reader.querySelector("input");
    const buttons = [...reader.querySelectorAll(".source button")];
    const sources = reader.querySelectorAll(".source");
    const page = button => find(button.getAttribute("aria-controls"));
    let selected;
    function select(button) {
      if (selected) {
        selected.removeAttribute("aria-current");
        page(selected).hidden = true;
        if (selected.parentElement !== button?.parentElement) selected.closest("details")?.removeAttribute("open");
      }
      selected = button;
      if (button) {
        button.setAttribute("aria-current", "true");
        button.closest("details")?.setAttribute("open", "");
        page(button).hidden = false;
        if (reader.getBoundingClientRect().top < 0) reader.scrollIntoView();
      }
    }
    function filterSections() {
      const query = search.value.trim().toLowerCase();
      const matches = buttons.filter(button => {
        button.hidden = !(button.textContent + "\n" + page(button).textContent).toLowerCase().includes(query);
        return !button.hidden;
      });
      for (const source of sources) source.hidden = !source.querySelector("button:not([hidden])");
      reader.parentElement.querySelector("[aria-live]").textContent = matches.length;
      reader.querySelector(".message").hidden = matches.length > 0;
      select(matches[0]);
      reader.querySelector(".sources").scrollTop = 0;
    }
    for (const button of buttons) button.addEventListener("click", () => select(button));
    for (const summary of reader.querySelectorAll("summary")) {
      summary.addEventListener("click", event => {
        const group = summary.parentElement;
        if (group.open) return;
        event.preventDefault();
        select(group.querySelector("button:not([hidden])"));
        summary.scrollIntoView({ block: "nearest" });
      });
    }
    search.addEventListener("input", filterSections);
    filterSections();
  }
}

const css = `
* { box-sizing:border-box }
:root { font:15px/1.5 "Segoe UI",system-ui,sans-serif; color:#192b39; background:#f6f8fa }
body { margin:auto; padding:24px clamp(14px,4vw,70px); max-width:1760px; overflow-wrap:anywhere }
button, input, select { font:inherit; color:inherit; border:1px solid #d5dee4; border-radius:9px; background:white }
button, select { cursor:pointer }
button:hover { border-color:#287e76; color:#116159 }
:focus-visible { outline:3px solid #2c70ba; outline-offset:3px }
header, .bar, .key, .progress, .total, .brand, .lane h2 { display:flex; align-items:center; gap:10px }
header, .bar, .key { justify-content:space-between }
header { padding-bottom:24px; flex-wrap:wrap; font-size:14px; color:#526776 }
.brand { min-width:0 }
.brand b { font-size:18px; letter-spacing:-.7px; color:#143446 }
.brand svg { flex:none }
h1,h2,h3 { margin:0; line-height:1.28 }
h1 { font-size:clamp(28px,3vw,40px); font-weight:650; letter-spacing:-.04em }
.progress { gap:16px; flex-wrap:wrap }
progress { accent-color:#088374; width:clamp(115px,12vw,200px); height:13px }
.total { gap:6px; white-space:nowrap; font-size:14px; color:#536474; font-variant-numeric:tabular-nums }
.total b { color:#1e394a }
#filters { display:grid; grid-template-columns:minmax(180px,1fr) minmax(170px,23%) minmax(170px,18%) auto; gap:10px; margin:24px 0 16px }
#filters > * { min-width:0; height:42px; padding:0 12px; font-size:14px }
#filters button { font-weight:600 }
#filters input { padding-left:36px }
#filters label { padding:0; position:relative }
#filters input { width:100%; height:100% }
#filters svg { position:absolute; top:12px; left:12px; color:#597180 }
.board { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:16px; align-items:start }
.lane { --accent:#52677b; background:#e9eef2; border-radius:15px; padding:12px; min-width:0 }
[data-state=IN_PROGRESS] { --accent:#2769bd; background:#e8f0fb }
[data-state=REVIEW] { --accent:#9a5711; background:#f6efe3 }
[data-state=DONE] { --accent:#007363; background:#e2f1ec }
.lane h2 { margin:4px 4px 16px; font-size:16px; color:var(--accent); font-weight:650 }
.lane h2:before { content:""; width:9px; height:9px; border-radius:50%; background:currentColor }
.count { margin-left:auto; background:#ffffffad; padding:3px 9px; border-radius:8px; font-size:13px }
.empty { padding:22px 4px; text-align:center; font-size:14px; color:#617382 }
article { display:contents }
.card { display:block; width:100%; text-align:left; border-color:#19344b13; padding:16px; border-radius:11px; box-shadow:0 2px 3px #34496709 }
[hidden] { display:none !important }
article:not(:last-child) .card { margin-bottom:10px }
.key { color:var(--accent); font-size:13px; font-weight:650; letter-spacing:.03em }
.key span { font-size:17px }
.card strong { display:block; margin:6px 0 10px; font-size:16px; line-height:1.37; letter-spacing:-.01em }
.hint,.reserve { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; font-size:13px; color:#536677; margin-top:7px }
.owner { display:flex; gap:7px; font-size:13px; color:#374f63; margin-top:14px; border-top:1px solid #e6edf2; padding-top:10px }
.owner:before { content:""; flex:none; margin-top:6px; width:7px; height:7px; border-radius:50%; border:1.5px solid var(--accent) }
.warning { color:#aa390e; font-weight:600 }
.card .warning { display:block; font-size:13px; margin-top:8px }
#issues { --accent:#a5340d; margin-top:18px; background:#ffede5 }
#issues .card { margin-bottom:8px }
.message { padding:20px; margin:0 0 18px; border:1px dashed #b6c6d0; border-radius:10px; text-align:center }
footer { margin-top:22px; color:#506678; font-size:13px; display:flex; gap:12px; justify-content:space-between; flex-wrap:wrap }
dialog { width:min(760px,94vw); max-width:none; max-height:90vh; padding:0; border:0; border-radius:16px; color:inherit; box-shadow:0 15px 70px #091c3633 }
dialog::backdrop { background:#12283c80 }
body:has(dialog[open]) { overflow:hidden }
.bar { padding:10px 24px; position:sticky; top:0; background:#fff; border-bottom:1px solid #d9e3ea }
.close { font-size:22px; line-height:1; width:36px; height:36px }
.copy { padding:clamp(16px,4vw,32px); line-height:1.6 }
.copy h2 { margin-bottom:10px; font-size:23px }
dl { background:#f4f7f9; padding:16px; border-radius:12px }
dt { color:#536778; font-size:13px; font-weight:600 }
dd { margin:0 }
dd + dt { margin-top:10px }
h3 { margin:20px 0 6px; font-size:18px }
.line { white-space:pre-wrap }
.line:empty { height:.55em }
a { color:#005f9c; text-underline-offset:3px }
code { background:#112d4810; border-radius:4px; padding:1px 4px; font-size:.94em }
nav { display:flex; background:#e5ecef; border-radius:11px; padding:4px; gap:3px }
nav a { flex:1; white-space:nowrap; text-align:center; text-decoration:none; padding:6px 20px; font-weight:600; color:#4c6270; border-radius:8px }
nav a[aria-current=true] { color:#08685e; background:white; box-shadow:0 1px 4px #0e23341c }
.problems { margin-top:18px; padding:16px; border-radius:12px; color:#843813; background:#fff0df; font-size:14px }
.reader { display:grid; grid-template-columns:clamp(310px,28vw,390px) minmax(0,1fr); gap:20px; align-items:start; margin-top:24px }
.outline { position:sticky; top:14px; align-self:start }
.outline input { width:100%; height:43px; padding:0 12px; font-size:14px }
.sources { max-height:calc(100vh - 100px); overflow:auto; padding:6px }
.source summary { cursor:pointer; padding:10px 6px; font-weight:600; font-size:14px }
.source summary span { display:block; font:12px/1.5 Consolas,monospace; color:#546977; margin:4px 0 0 16px }
.source summary:hover,.source[open] summary { color:#08685e }
details.source { padding:4px 0; border-bottom:1px solid #dfe7ed }
details.source[open] { padding-bottom:12px }
details.source button { padding-left:22px }
.doc-title { margin-top:22px; color:#526776; font-weight:600; font-size:14px }
.reading .doc-title + h2 { margin-top:6px }
.source h2 { font:600 13px/1.45 Consolas,monospace; color:#546977; margin:18px 10px 6px }
.source button { background:none; border:none; display:block; width:100%; padding:8px 12px; text-align:left; font-size:14px }
.source button:hover { background:#e8eef3 }
.source button[aria-current] { color:#075d53; background:#daf0e9; font-weight:650; box-shadow:inset 3px 0 #087568 }
.reading { background:white; border:1px solid #dfe7ed; border-radius:15px; padding:clamp(16px,3vw,40px); line-height:1.65 }
.reading h2 { font-size:clamp(21px,2vw,28px); letter-spacing:-.025em; margin:20px 0 16px }
.reading p { max-width:84ch; margin:12px 0; white-space:pre-wrap }
.reading p:last-child { margin-bottom:0 }
.origin { font-size:13px; display:flex; gap:8px; justify-content:space-between; flex-wrap:wrap; color:#556d7e }
.origin a { font-family:Consolas,monospace }
.reading pre { background:#f4f7f9; padding:14px; border-radius:8px; white-space:pre-wrap }
.table { overflow:auto }
.reading table { border-collapse:collapse; font-size:14px; line-height:1.5 }
.reading td,.reading th { border:1px solid #dee7eb; padding:10px; text-align:left; vertical-align:top; min-width:12ch }
.reading th { background:#f3f7f9 }
@media (max-width:860px) {
  nav { order:1; width:100%; margin-top:10px }
  .reader { grid-template-columns:minmax(0,1fr); gap:12px; margin-top:16px }
  .outline { position:static }
  .sources { max-height:30vh }
}
@media (max-width:1050px) {
  .board { grid-template-columns:repeat(2,minmax(0,1fr)) }
}
@media (max-width:740px) {
  .progress { flex-direction:column; align-items:start; gap:10px }
  #filters { grid-template-columns:1fr 1fr; gap:8px }
  #filters label { grid-column:1 / -1 }
  #filters button { grid-column:1 / -1; height:34px }
}
@media (max-width:540px) {
  .board { grid-template-columns:1fr }
  header { gap:4px; padding-bottom:16px }
  nav a { flex:auto; padding:7px 4px; font-size:13px }
  .lane h2 { margin-bottom:8px }
  .empty { padding:6px 0 }
}
`;

function page(items, sources) {
  const ids = new Set(items.map(item => item.id));
  const owners = [...new Set(items.map(item => item.owner))].sort();
  const groups = new Map([...states.keys(), "UNKNOWN"].map(key => [key, []]));
  for (const card of items) {
    groups.get(states.has(card.state) ? card.state : "UNKNOWN").push(renderCard(card, ids));
  }
  function lane([state, name]) {
    const list = groups.get(state);
    return `<section class="lane" data-state="${state}"${state === "UNKNOWN" ? ' id="issues"' : ""}>
      <h2>${name} <span class="count">${list.length}</span></h2>
      ${list.join("\n")}
      <div class="empty"${list.length ? " hidden" : ""}>Задач нет</div>
    </section>`;
  }
  const done = groups.get("DONE").length;
  const unknown = groups.get("UNKNOWN").length;
  const project = html(path.basename(process.cwd()));
  const script = `(${browser.toString()})();`.replaceAll("\r\n", "\n");
  const digest = createHash("sha256").update(script).digest("base64");
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${sources.length ? "Доска Room" : "Доска задач"} · ${project}</title>
<style>${css}</style>
</head>
<body>
<header>
  <div class="brand">
    <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#087568"/><path stroke="white" stroke-width="4" stroke-linecap="round" d="M9 10v12M16 10v5M23 10v9"/></svg>
    <b>Room</b> / ${project}
  </div>
  ${sources.length ? `<nav aria-label="Доска Room"><a href="#tasks" aria-controls="task-panel">Задачи</a>${sources.map(({ kind, name }) =>
    `<a href="#${kind}" aria-controls="${kind === "rules" ? "rule" : kind}-panel">${name}</a>`).join("")}</nav>` : ""}
  <span>Локальный снимок · ${new Date().toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })}</span>
</header>
<main>
<div id="task-panel">
  <div class="progress">
    <h1>Доска задач</h1>
    <div class="total"><progress aria-label="Готово" max="${items.length || 1}" value="${done}"></progress>Готово <b>${done} из ${items.length}</b></div>
  </div>
  <form id="filters" role="search">
    <label>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="8" r="6"/><path d="M13 13l5 5"/></svg>
      <input id="query" type="search" placeholder="Поиск по ID и тексту" aria-label="Поиск по ID и тексту">
    </label>
    <select id="owner" aria-label="Исполнитель"><option value="">Все исполнители</option>
      ${owners.map(name => `<option value="${html(name)}">${html(name)}</option>`).join("")}
    </select>
    <select id="state" aria-label="Состояние"><option value="">Все состояния</option>
      ${[...states].map(([value, name]) => `<option value="${value}">${name}</option>`).join("")}
      ${unknown ? '<option value="UNKNOWN">Уточнить статус</option>' : ""}
    </select>
    <button type="reset">Сбросить</button>
  </form>
  ${items.length ? "" : '<p class="message">Карточек пока нет. Создайте первую задачу в <code>management/tasks/</code> и пересоберите доску.</p>'}
  <p class="message" id="nothing" hidden>Ничего не найдено. Измените запрос или сбросьте фильтры.</p>
  <div class="board">${[...states].map(lane).join("\n")}</div>
  ${unknown ? lane(["UNKNOWN", "Уточните состояние в карточке"]) : ""}
<footer>
  <span aria-live="polite">Показано <b id="visible">${items.length}</b> из ${items.length}</span>
  <span>После правок запустите <code>node .room/board.cjs</code> и обновите страницу.</span>
</footer>
</div>
${sources.map(catalogPanel).join("\n")}
</main>
<script>${script}</script>
</body>
</html>
`;
}

const signature = (contents, kind) => "<!-- Room " + kind + " " + createHash("sha256").update(contents).digest("hex") + " -->\n";

function isSnapshot(text, kind = "board") {
  return text.startsWith(signature(text.slice(text.indexOf("\n") + 1), kind));
}

// Сначала готовим все снимки. HTML публикуем последним, при сбое возвращаем прежние индексы.
function publish(snapshots) {
  const pending = [];
  let published = false;
  try {
    for (const { file, kind, body } of snapshots) {
      const temp = ".room/board." + randomUUID() + ".tmp";
      if (body === null) {
        // Без инвентарника нельзя считать произвольный файл на месте индекса своим.
        let old;
        try { old = read(file, true); } catch { continue; }
        if (isSnapshot(old, kind)) pending.push({ file, temp, old, remove: true });
        continue;
      }
      const old = stat(file) ? read(file) : null;
      if (old !== null && !isSnapshot(old, kind)) {
        throw Error("Сохраните свой файл " + file + " под другим именем перед пересборкой.");
      }
      const content = signature(body, kind) + body;
      if (content === old) continue;
      const fd = fs.openSync(temp, "wx");
      pending.push({ file, temp, old });
      try { fs.writeFileSync(fd, content); }
      finally { fs.closeSync(fd); }
    }
    for (const item of pending) {
      if (item.remove) fs.renameSync(item.file, item.temp);
      else fs.renameSync(item.temp, item.file);
      item.saved = true;
    }
    published = true;
  } catch (error) {
    for (const { saved, file, temp, old, remove } of pending) {
      if (!saved) continue;
      if (old === null) fs.unlinkSync(file);
      else {
        if (!remove) fs.writeFileSync(temp, old, { flag: "wx" });
        fs.renameSync(temp, file);
      }
    }
    throw error;
  } finally {
    for (const item of pending) {
      if (!item.remove || published) fs.rmSync(item.temp, { force: true });
    }
  }
}

function main() {
  if (!directory(".room") || fs.realpathSync(".room") !== fs.realpathSync(__dirname)) {
    throw Error("Запустите node .room/board.cjs из корня проекта.");
  }
  const all = catalogs.map(item => ({ ...item, data: catalog(item) }));
  const sources = all.filter(item => item.data);
  publish([
    ...all.map(item => ({ file: item.index, kind: item.kind, body: item.data ? renderIndex(item, item.data) : null })),
    { file: output, kind: "board", body: page(cards(), sources).replaceAll("\r\n", "\n") },
  ]);
  for (const { data, label } of sources) {
    if (data.warnings.length) console.warn(`Проверьте источники ${label}:\n` + data.warnings.join("\n"));
  }
  console.log("Готово. Откройте " + output + " в браузере или обновите страницу."
    + sources.map(item => ` Индекс ${item.label} — ${item.index}.`).join(""));
}

try {
  main();
} catch (error) {
  console.error("Доска Room — " + error.message);
  process.exitCode = 1;
}
