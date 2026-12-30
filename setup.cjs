"use strict";

// Запускается из корня проекта-получателя. Ни один путь не берём из его манифеста.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");

const manifest = ".room/installation.json";
const generator = ".room/board.cjs";
const snapshots = {
  board: ".room/board.html",
  rules: ".room/rules-index.md",
  docs: ".room/docs-index.md",
};
const inventories = {
  ".room/rules-sources.md": "# Источники правил\n\n- AGENTS.md\n- .room/roles/\n- .room/workflows/\n",
  ".room/docs-sources.md": "# Источники документации\n\n- .room/guide/\n",
};
const files = [
  generator, ".room/release.cjs", ".room/.gitignore",
  ".room/guide/README.md", ".room/guide/setup.md", ".room/guide/work.md", ".room/guide/release.md",
  ".room/roles/main.md", ".room/roles/developer.md", ".room/roles/reviewer.md",
  ".room/workflows/task.md", ".room/workflows/documentation.md",
  ".room/templates/task.md", ".room/templates/contract.md", ".room/templates/module.md",
  ".room/templates/function.md", ".room/templates/decision.md",
  ".room/templates/proposal.md", ".room/templates/report.md", ".agents/skills/room/SKILL.md",
];
const dirs = [".room", ".agents", ".agents/skills", ".agents/skills/room",
  ".room/roles", ".room/templates", ".room/workflows", ".room/guide"];
const start = "<!-- room:start -->";
const end = "<!-- room:end -->";
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const hash = text => createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function read(file) {
  const info = stat(file);
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1) throw Error("Ожидался обычный файл без ссылок: " + file);
  const bytes = fs.readFileSync(file);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes) || text.includes("\0")) throw Error("Нужен UTF-8: " + file);
  return text;
}

function instructions(branch, taskPrefix) {
  return [
    start,
    "## Room",
    "",
    "Основная ветка проекта — `" + branch + "`. Актуальные карточки находятся в `management/tasks/` этой ветки.",
    "Для новой карточки используй `management/tasks/" + taskPrefix + "-NNN.md` и номер на единицу больше максимального среди ROOM и TASK, от 001. Старые ID сохраняй.",
    "В другой рабочей копии читай карточку из основной ветки через `git show`, подставив её имя и путь к карточке.",
    "Для небольших правок карточка не нужна. По поручению пользователя основной чат назначает разных субагентов для разработки и проверки.",
    "По запросу работай в отдельных чатах. Если субагенты недоступны, передавай задачу вручную. Не запускай фоновых диспетчеров.",
    "Для передачи задачи прочитай [порядок работы](.room/workflows/task.md) и свою роль.",
    "Следуй [правилам документирования](.room/workflows/documentation.md) при постановке, изменении интерфейсов и приёмке.",
    "",
    "- [Основной чат](.room/roles/main.md) — роль по умолчанию. Ведёт карточки, принимает изменения и выполняет обязанности менеджера, архитектора и библиотекаря.",
    "- [Разработка](.room/roles/developer.md) работает в отдельном worktree.",
    "- [Проверка](.room/roles/reviewer.md) независимо проверяет конкретный коммит без правок.",
    "",
    "Если в проекте есть room-release.json, следуй [порядку выпуска](.room/workflows/task.md#чистый-релиз). Выпускай версию только по явному поручению пользователя.",
    "Сохраняй чужие правки. Связь с другими чатами и слияние выполняй по явному поручению пользователя.",
    "",
    "## Доска и индексы Room для основного чата",
    "",
    "1. В начале работы прочитай `.room/rules-index.md`. Сверяй требования и исключения с исходными правилами.",
    "2. По необходимости находи документы в `.room/docs-index.md` и читай нужные разделы.",
    "3. При переносе источников обновляй пути в `.room/rules-sources.md` или `.room/docs-sources.md`. Без соответствующего списка работай по исходникам, вкладка и индекс отключены.",
    "4. После изменения карточек, правил, документации или списков запускай `node .room/board.cjs` из корня основной копии. Если нет `.room/board.html` или индекса подключённого списка, выполни команду до чтения индексов.",
    "",
    "[Руководство Room](.room/guide/README.md) · [Установка, обновление и удаление](.room/guide/setup.md)",
    end,
  ].join("\n");
}

function agents(text, old, next, remove) {
  const body = text ?? "";
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const block = instructions(next.branch, next.taskPrefix).replaceAll("\n", eol);
  next.agents = { created: old ? old.agents.created : text === null, hash: hash(block) };
  let before = body, after = "";
  if (old) {
    const first = body.indexOf(start), last = body.indexOf(end);
    if (remove && first < 0 && last < 0) return text;
    if (first < 0 || last < first || first !== body.lastIndexOf(start) || last !== body.lastIndexOf(end)
        || hash(body.slice(first, last + end.length)) !== old.agents.hash) {
      throw Error("Блок Room в AGENTS.md изменён. Сохрани свои правила вне блока и восстанови его из Git.");
    }
    before = body.slice(0, first);
    after = body.slice(last + end.length).replace(/^\r?\n/, "");
    if (old.agents.addedBreak && !after) before = before.replace(/\r?\n$/, "");
  } else if (body.includes(start) || body.includes(end)) {
    throw Error("В AGENTS.md есть блок Room без записи об установке.");
  }
  if (remove) return old.agents.created && !before && !after ? null : before + after;
  next.agents.addedBreak = Boolean(before && !before.endsWith("\n"));
  return before + (next.agents.addedBreak ? eol : "") + block + eol + after;
}

function apply(changes, missing) {
  const written = [];
  const created = [];
  try {
    for (const dir of missing) {
      fs.mkdirSync(dir);
      created.push(dir);
    }
    for (const item of changes) {
      if (read(item.file) !== item.before) throw Error("Файл изменился во время установки: " + item.file);
      if (item.before === null) {
        fs.writeFileSync(item.file, item.after, { flag: "wx" });
        written.push(item);
      } else {
        written.push(item);
        if (item.after === null) fs.unlinkSync(item.file);
        else fs.writeFileSync(item.file, item.after);
      }
    }
  } catch (error) {
    for (const { file, before, after } of written.reverse()) {
      try {
        const actual = read(file);
        if (actual === before) continue;
        if (before === null && actual === after) fs.unlinkSync(file);
        else if (before !== null) fs.writeFileSync(file, before);
      } catch {
        console.error("Проверь файл после ошибки:", file);
      }
    }
    cleanEmpty(created);
    throw error;
  }
}

function cleanEmpty(created) {
  for (const dir of created.reverse()) {
    if (stat(dir)?.isDirectory() && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
  }
}

// Для remove достаточно самого setup.cjs. Код из проекта не загружаем.
// Как в board.cjs, сверяем исходный текст локального снимка без нормализации строк.
function isSnapshot(text, kind) {
  const body = text.slice(text.indexOf("\n") + 1);
  const sum = createHash("sha256").update(body).digest("hex");
  return text.startsWith("<!-- Room " + kind + " " + sum + " -->\n");
}

/**
 * Устанавливает, обновляет или удаляет Room в текущем проекте. С --dry-run показывает только план.
 * При update ветка и префикс меняются только по флагам --use-current-branch и --task-prefix.
 * Создаёт начальные списки источников один раз. Снимки собирают отдельно через node .room/board.cjs.
 * Ветки Git и room-release.json принадлежат проекту. Конфликт файлов прерывает операцию до записи.
 * @example main("update", "--use-current-branch", "--dry-run")
 */
function main(action, ...options) {
  const useCurrent = options.includes("--use-current-branch");
  const extra = options.filter(arg => arg !== "--dry-run" && arg !== "--use-current-branch");
  if (!["install", "update", "remove"].includes(action)
      || new Set(options).size !== options.length
      || (action !== "update" && (useCurrent || extra.length))
      || (extra.length && (extra.length !== 1 || !/^--task-prefix=(TASK|ROOM)$/.test(extra[0])))) {
    throw Error("Из корня своего проекта запусти node ../Room-project/setup.cjs install|update|remove [--dry-run]. "
      + "Опции update: [--task-prefix=TASK|ROOM] [--use-current-branch].");
  }
  if (!stat(".git") || git("rev-parse", "--show-prefix") || fs.realpathSync(".") === fs.realpathSync(__dirname)) {
    throw Error("Перейди в корень Git-проекта, к которому нужно подключить Room.");
  }
  for (const dir of dirs) {
    const info = stat(dir);
    if (info && !info.isDirectory()) throw Error("Вместо каталога найден файл или ссылка: " + dir);
  }
  const raw = read(manifest);
  const old = raw === null ? null : JSON.parse(raw);
  const remove = action === "remove";
  if (raw !== null && (old?.format !== 1 || !old.agents || !Array.isArray(old.createdDirs)
      || typeof old.branch !== "string" || !old.branch || /[\r\n`]/.test(old.branch)
      || (Object.hasOwn(old, "taskPrefix") && !["ROOM", "TASK"].includes(old.taskPrefix))
      || (Object.hasOwn(old, "inventories") && (!old.inventories || typeof old.inventories !== "object"
        || Array.isArray(old.inventories) || Object.entries(old.inventories).some(([file, sum]) =>
          !Object.hasOwn(inventories, file) || typeof sum !== "string" || !/^[a-f0-9]{64}$/.test(sum))))
      || !old.files || Object.keys(old.files).some(file => !files.includes(file)))) {
    throw Error("Неизвестный формат " + manifest + ". Проверь версию установщика и файл в Git.");
  }
  if (!old && action !== "install") throw Error("Нет " + manifest + ". Для ручной установки см. README Room.");
  if (old && action === "install") return console.log("Room уже установлен. Для обновления выбери update.");

  const branch = old && !useCurrent ? old.branch : git("symbolic-ref", "HEAD").replace(/^refs\/heads\//, "");
  if (!branch || /[\r\n`]/.test(branch)) throw Error("Проверь имя основной ветки.");
  const missing = remove ? [] : dirs.filter(dir => !stat(dir));
  const createdDirs = dirs.filter(dir => missing.includes(dir) || old?.createdDirs.includes(dir));
  const previous = old ? old.taskPrefix ?? "ROOM" : "TASK";
  const taskPrefix = extra[0]?.split("=")[1] ?? previous;
  const next = { format: 1, branch, taskPrefix, createdDirs, files: {}, inventories: {} };
  const changes = [];
  function plan(file, before, after) {
    if (before !== after) changes.push({ file, before, after });
  }
  for (const file of files) {
    const local = read(file);
    const owned = Object.hasOwn(old?.files ?? {}, file);
    if (remove && (!owned || local === null)) continue;
    if (!owned && local !== null) throw Error("Уже есть файл проекта: " + file);
    if (owned && (local === null || hash(local) !== old.files[file])) {
      throw Error("Локальная правка: " + file + ". Сохрани её отдельно и восстанови исходную версию Room.");
    }
    const source = remove ? null : read(path.join(__dirname, file));
    if (!remove && !source) throw Error("В поставке Room отсутствует " + file);
    if (!remove) next.files[file] = hash(source);
    if (remove || !owned || next.files[file] !== old.files[file]) plan(file, local, source);
  }
  // Поле inventories появляется при первом подключении каталогов. Даже пустое
  // поле означает, что владелец уже мог удалить списки, отключив вкладки.
  for (const [file, initial] of Object.entries(inventories)) {
    const local = read(file);
    if (!remove && !old?.inventories && local === null) {
      plan(file, null, initial);
      next.inventories[file] = hash(initial);
    } else if (local !== null && old?.inventories?.[file] === hash(local)) {
      if (remove) plan(file, local, null);
      else next.inventories[file] = old.inventories[file];
    }
  }
  for (const [kind, file] of Object.entries(snapshots)) {
    if (!stat(file)) continue;
    if (!Object.hasOwn(old?.files ?? {}, generator)) {
      if (!remove) throw Error("Уже есть файл проекта: " + file);
      continue;
    }
    // В прежней установке генератор уже мог собрать индексы по своим спискам проекта.
    if (!remove) {
      if (kind !== "board" && !old.inventories && !isSnapshot(read(file), kind)) {
        throw Error("Уже есть файл проекта: " + file);
      }
      continue;
    }
    if (kind !== "board" && !old.inventories) continue;
    let text;
    try { text = read(file); } catch { /* Сохраняем нечитаемый или чужой файл. */ }
    if (text && isSnapshot(text, kind)) plan(file, text, null);
    else console.warn("Сохраняю изменённый " + file + ". После удаления исключений Git проверь git status.");
  }
  const rules = read("AGENTS.md");
  plan("AGENTS.md", rules, agents(rules, old, next, remove));
  const metadata = JSON.stringify(next, null, 2) + "\n";
  if (remove || !raw || hash(raw) !== hash(metadata)) plan(manifest, raw, remove ? null : metadata);

  console.log("Проект:", process.cwd(), "· основная ветка:", old && old.branch !== branch ? old.branch + " → " + branch : branch);
  if (!remove) console.log("Префикс новых задач:", previous === taskPrefix ? taskPrefix : previous + " → " + taskPrefix);
  for (const { file, before, after } of changes) console.log(after === null ? "-" : before === null ? "+" : "~", file);
  if (options.includes("--dry-run")) return console.log("Предпросмотр. Файлы не изменены.");
  if (changes.length) {
    apply(changes, missing);
    if (remove) cleanEmpty(createdDirs);
    console.log("Готово. Проверь git status и сохрани нужные изменения в Git.");
  } else console.log("Изменений нет.");
  if (!remove) console.log("Выполни node .room/board.cjs из корня проекта и открой .room/board.html. Руководство — .room/guide/README.md.");
}

try {
  main(...process.argv.slice(2));
} catch (error) {
  console.error("Room:", error.message);
  process.exitCode = 1;
}
