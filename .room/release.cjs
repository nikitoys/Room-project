"use strict";

// Запуск из корня проекта. Снимок строится из объектов Git без checkout и временного индекса.
const { spawnSync } = require("node:child_process");

const config = "room-release.json";
const versionPattern = /^v\d+\.\d+\.\d+$/;
const key = value => value.normalize("NFC").toLowerCase();
const regular = entry => /^(100644|100755) blob /.test(entry);

function git(args, input, allowOne = false) {
  const result = spawnSync("git", ["--no-optional-locks", "--no-replace-objects", ...args], {
    input, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" },
  });
  if (result.error) throw result.error;
  if (allowOne && result.status === 1) return null;
  if (result.status !== 0) throw Error(result.stderr.toString().trim() || "Ошибка git " + args[0]);
  const text = result.stdout.toString("utf8");
  if (!Buffer.from(text).equals(result.stdout)) throw Error("Нужны пути и конфигурация в UTF-8.");
  return text.replace(/\r?\n$/, "");
}

function tree(commit) {
  const files = new Map();
  if (!commit) return files;
  for (const record of git(["ls-tree", "-rz", commit]).split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    files.set(record.slice(tab + 1), record.slice(0, tab));
  }
  return files;
}

function readConfig(files) {
  const entry = files.get(config);
  if (!regular(entry)) throw Error("Сохрани обычный файл " + config + " в Git.");
  const data = JSON.parse(git(["cat-file", "blob", entry.split(" ")[2]]));
  const { development, release, files: rules, checks } = data ?? {};
  for (const name of [development, release]) {
    if (typeof name !== "string" || !name || name === "HEAD" || name.startsWith("-")
        || name.includes("\0") || Buffer.from(name).toString() !== name) {
      throw Error("Укажи имена локальных веток development и release.");
    }
    git(["check-ref-format", "refs/heads/" + name]);
  }
  if (key(development) === key(release)) throw Error("Нужны разные ветки разработки и выпуска.");
  if (!Array.isArray(rules) || !rules.length || rules.some(rule => !rule || Object.keys(rule).length !== 2)) {
    throw Error("Нужен непустой список files с парами from и to.");
  }
  if (data.tagPrefix !== undefined && (typeof data.tagPrefix !== "string"
      || !/^(?:[a-zA-Z0-9_-]+\/)?$/.test(data.tagPrefix))) throw Error("Проверь tagPrefix, например calculator/.");
  if (Object.keys(data).some(field => !["development", "release", "files", "checks", "tagPrefix"].includes(field))
      || !Array.isArray(checks) || checks.some(args =>
    !Array.isArray(args) || args.some(arg => typeof arg !== "string" || arg.includes("\0")) || !args[0]?.trim())) {
    throw Error("Проверь поля " + config + " и команды checks.");
  }
  return data;
}

function checkPath(path) {
  if (typeof path !== "string" || Buffer.from(path).toString() !== path || path.split("/").some(part =>
    !part || /[\\:*?"<>|\x00-\x1f\x7f]|[ .]$/.test(part) || /^(?:\.git|git~1|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))) {
    throw Error("Недопустимый путь: " + JSON.stringify(path));
  }
}

// Различия только в регистре и нормализации имён могут потерять файлы при распаковке.
function select(files, rules) {
  const root = new Map();
  const result = new Map();
  function add(from, to) {
    checkPath(to);
    const entry = files.get(from);
    if (!regular(entry)) throw Error("Ссылка или подмодуль в выборке: " + from);
    const parts = to.split("/");
    let dir = root;
    for (const [i, name] of parts.entries()) {
      const id = key(name);
      const old = dir.get(id);
      const leaf = i === parts.length - 1;
      if (old && (leaf || !old.children || old.name !== name)) throw Error("Коллизия путей: " + to);
      if (leaf) dir.set(id, { name, entry });
      else {
        if (!old) dir.set(id, { name, children: new Map() });
        dir = dir.get(id).children;
      }
    }
    result.set(to, entry);
  }
  for (const { from, to } of rules) {
    checkPath(from);
    if (files.has(from)) {
      add(from, to);
    } else {
      if (to !== ".") checkPath(to);
      const before = result.size;
      for (const path of files.keys()) {
        if (!path.startsWith(from + "/")) continue;
        const relative = path.slice(from.length + 1);
        add(path, to === "." ? relative : to + "/" + relative);
      }
      if (result.size === before) throw Error("В коммите нет файлов по пути " + from);
    }
  }
  return { root, files: result };
}

function writeTree(dir) {
  let records = "";
  for (const { name, entry, children } of dir.values()) {
    const row = children ? "040000 tree " + writeTree(children) : entry;
    records += row + "\t" + name + "\0";
  }
  return git(["mktree", "-z"], records);
}

function checkWorkspace(source, dev, target) {
  if (git(["symbolic-ref", "-q", "--no-recurse", "HEAD"], undefined, true) !== dev
      || git(["rev-parse", "--verify", "HEAD"]) !== source) {
    throw Error("Перейди на исходный коммит ветки " + dev.slice(11) + ".");
  }
  if (git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"])) {
    throw Error("Нужна чистая рабочая копия. Проверь git status.");
  }
  const worktrees = git(["worktree", "list", "--porcelain", "-z"]).split("\0");
  if (worktrees.some(line => key(line) === key("branch " + target))) {
    throw Error("Ветка выпуска занята в worktree: " + target);
  }
}

function refs(target, tag) {
  const refs = new Map();
  for (const row of git(["for-each-ref", "--format=%(refname)%00%(objectname)", "refs/heads", "refs/tags"]).split("\n")) {
    const [name, id] = row.split("\0");
    if (key(name) === key(tag)) throw Error("Тег уже существует: " + name);
    if (key(name) === key(target) && name !== target) throw Error("Неоднозначное имя ветки: " + name);
    refs.set(name, id);
  }
  for (const ref of [target, tag]) {
    if (git(["symbolic-ref", "-q", "--no-recurse", ref], undefined, true)) {
      throw Error("Обнаружена символическая ссылка: " + ref);
    }
  }
  return refs;
}

// При миграции разрешён предок исходного коммита. Затем сверяем метку выпуска и его источник.
function previousTag(previous, source, refs, prefix) {
  const ancestor = sha => git(["merge-base", "--is-ancestor", sha, source], undefined, true) !== null;
  if (!previous || ancestor(previous)) return null;
  const message = git(["cat-file", "commit", previous]).split("\n\n").slice(1).join("\n\n");
  const match = /^Room release ([a-zA-Z0-9_-]+\/)?(v\d+\.\d+\.\d+)\n\nRoom-source: ([a-f0-9]+)$/.exec(message);
  if (match && (match[1] ?? "") === prefix && match[3].length === source.length) {
    const tag = "refs/tags/" + prefix + match[2];
    if (refs.get(tag) === previous && ancestor(match[3])) return tag;
  }
  throw Error("Посторонние изменения в ветке выпуска или не подтверждён предыдущий релиз.");
}

function showPlan(version, source, data, previous, files) {
  console.log(version, data.development, source, "→", data.release, previous || "(новая ветка)");
  const old = tree(previous);
  for (const [path, entry] of files) {
    console.log(old.get(path) === entry ? "=" : old.has(path) ? "~" : "+", path);
    old.delete(path);
  }
  for (const path of old.keys()) console.log("-", path);
  console.log("Проверки:", JSON.stringify(data.checks));
}

/** Из чистой ветки разработки показать план (--dry-run) или собрать локальную ветку и тег (--apply). */
function main(version, mode, ...extra) {
  if (!versionPattern.test(version) || !["--dry-run", "--apply"].includes(mode) || extra.length) {
    throw Error("Вызов: node .room/release.cjs vX.Y.Z --dry-run|--apply");
  }
  if (["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"].some(name => process.env[name])) {
    throw Error("Запускай сборку без переопределения путей Git в окружении.");
  }
  if (git(["rev-parse", "--show-prefix"]) || git(["rev-parse", "--is-inside-work-tree"]) !== "true") {
    throw Error("Перейди в корень Git-проекта.");
  }
  const source = git(["rev-parse", "--verify", "HEAD"]);
  const tracked = tree(source);
  const data = readConfig(tracked);
  const { root, files } = select(tracked, data.files);
  const dev = "refs/heads/" + data.development;
  const target = "refs/heads/" + data.release;
  const prefix = data.tagPrefix ?? "";
  const tag = "refs/tags/" + prefix + version;
  checkWorkspace(source, dev, target);
  const current = refs(target, tag);
  const previous = current.get(target);
  const priorTag = previousTag(previous, source, current, prefix);
  showPlan(prefix + version, source, data, previous, files);
  if (mode === "--dry-run") return console.log("Предпросмотр. Проверки не запускались.");

  for (const [command, ...args] of data.checks) {
    const result = spawnSync(command, args, { stdio: "inherit", shell: false });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error("Не прошла проверка: " + JSON.stringify([command, ...args]));
  }
  if (data.checks.length) checkWorkspace(source, dev, target);
  const message = "Room release " + prefix + version + "\n\nRoom-source: " + source + "\n";
  const commit = git(["commit-tree", writeTree(root), ...(previous ? ["-p", previous] : [])], message);
  checkWorkspace(source, dev, target);
  if (refs(target, tag).get(target) !== previous) throw Error("Ветка выпуска изменилась во время сборки.");

  // Одна транзакция сверяет исходные ссылки и защищает от параллельной записи в ветку и тег.
  const transaction = [
    "verify " + dev, source,
    ...(priorTag ? ["verify " + priorTag, previous] : []),
    ...(previous ? ["update " + target, commit, previous] : ["create " + target, commit]),
    "create " + tag, commit, "",
  ];
  git(["update-ref", "--no-deref", "--stdin", "-z"], transaction.join("\0"));
  console.log("Создан локальный релиз", data.release, prefix + version, commit);
}

try {
  main(...process.argv.slice(2));
} catch (error) {
  console.error("Room:", error.message);
  process.exitCode = 1;
}
