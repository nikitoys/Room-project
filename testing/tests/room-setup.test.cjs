"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { dirname, join } = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");

const skill = ".agents/skills/room/SKILL.md";
const template = ".room/templates/task.md";
const agents = "AGENTS.md";
const generator = ".room/board.cjs";
const release = ".room/release.cjs";
const board = ".room/board.html";
const rulesList = ".room/rules-sources.md";
const docsList = ".room/docs-sources.md";
const rulesIndex = ".room/rules-index.md";
const docsIndex = ".room/docs-index.md";
const guides = [".room/guide/README.md", ".room/guide/setup.md", ".room/guide/work.md", ".room/guide/release.md"];
const manifest = ".room/installation.json";
const previous = [
  ".room/roles/main.md", ".room/roles/developer.md", ".room/roles/reviewer.md",
  ".room/workflows/task.md", template, ".room/templates/decision.md",
  ".room/templates/proposal.md", ".room/templates/report.md", skill,
];
const additions = [
  generator, release, ".room/.gitignore", ...guides,
  ".room/templates/contract.md", ".room/templates/module.md",
  ".room/templates/function.md", ".room/workflows/documentation.md",
];
const read = path => fs.readFileSync(path, "utf8");

function snapshot(root, prefix = "", files = {}) {
  for (const entry of fs.readdirSync(join(root, prefix), { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const path = prefix + entry.name;
    if (entry.isDirectory()) snapshot(root, path + "/", files);
    else files[path] = read(join(root, path));
  }
  return files;
}

function fixture(t) {
  const tmp = fs.mkdtempSync(join(os.tmpdir(), "room setup-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
  const source = path => join(tmp, "Room", path);
  const cwd = join(tmp, "project");
  const target = path => join(cwd, path);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = join(tmp, ".gitconfig");
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  execFileSync("git", ["init", "-q", "-b", "main", cwd], { cwd: tmp, env });
  for (const path of ["setup.cjs", ...previous, ...additions]) {
    fs.cpSync(join(__dirname, "../..", path), source(path), { recursive: true });
  }
  fs.mkdirSync(source("source/calculator"), { recursive: true });
  fs.writeFileSync(source("source/calculator/index.html"), "Пример");

  function run(action, { dry = false, fails = false, options = [] } = {}) {
    const before = snapshot(cwd);
    const args = [source("setup.cjs"), action, ...options];
    if (dry) args.push("--dry-run");
    const result = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status === 0, !fails, action + "\n" + result.stderr + result.stdout);
    if (dry || fails) assert.deepEqual(snapshot(cwd), before);
    return result.stdout + result.stderr;
  }
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
  const build = () => execFileSync(process.execPath, [generator], { cwd, env });
  return { run, source, target, git, build, files: () => snapshot(cwd) };
}

function previousInstallation(t) {
  const project = fixture(t);
  const hash = text => createHash("sha256").update(text).digest("hex");
  const block = "<!-- room:start -->\n## Room\n<!-- room:end -->";
  const files = {};
  function write(path, text) {
    const file = project.target(path);
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  for (const path of previous) {
    const text = "Старая версия " + path;
    write(path, text);
    files[path] = hash(text);
  }
  write(agents, "До\n" + block + "\nПосле\n");
  write(".room/installation.json", JSON.stringify({
    format: 1, branch: "main", createdDirs: [], files,
    agents: { created: false, addedBreak: false, hash: hash(block) },
  }));
  return { ...project, write };
}

test("Room обновляет шаблон и оставляет правила проекта, роли и карточки при удалении", t => {
  const { run, source, target, files } = fixture(t);
  const role = ".room/roles/local.md";
  const card = "management/tasks/ROOM-042.md";
  const original = "# Правила проекта\r\n";
  fs.writeFileSync(target(agents), original);
  fs.mkdirSync(target(".room/roles"), { recursive: true });
  fs.writeFileSync(target(role), "Аналитик");
  run("install", { dry: true });
  run("install");
  const installed = files();
  assert.match(installed[agents], /<!-- room:start -->[\s\S]*`main`[\s\S]*<!-- room:end -->/);
  assert.equal(JSON.parse(installed[manifest]).branch, "main");
  assert.equal(JSON.parse(installed[manifest]).taskPrefix, "TASK");
  assert.ok(installed[agents].includes("management/tasks/TASK-NNN.md"));
  assert.ok(installed[agents].includes("node .room/board.cjs"));
  assert.ok(installed[agents].includes("субагентов"));
  assert.equal(installed[board], undefined);
  for (const path of additions) assert.ok(installed[path], path);
  const expected = { ...snapshot(source(""), ".room/"), [skill]: read(source(skill)) };
  for (const [path, content] of Object.entries(expected)) assert.equal(installed[path], content, path);
  assert.equal(installed["source/calculator/index.html"], undefined);
  fs.mkdirSync(target("management/tasks"), { recursive: true });
  fs.writeFileSync(target(card), "История проекта");
  fs.appendFileSync(target(agents), "\nНовое правило\n");
  fs.appendFileSync(source(template), "\nНовый раздел\n");
  run("update", { dry: true });
  run("update");
  assert.equal(read(target(template)), read(source(template)));
  assert.equal(read(target(agents)).match(/<!-- room:start -->/g).length, 1);
  run("remove", { dry: true });
  run("remove");
  assert.deepEqual(files(), {
    [agents]: original + "\nНовое правило\n", [role]: "Аналитик", [card]: "История проекта",
  });
});

test("Обновление прежней установки добавляет шаблоны и сохраняет документы проекта", t => {
  const { run, source, files, write } = previousInstallation(t);
  const docs = {
    "architecture/contracts/example.md": "Контракт",
    "architecture/modules/example.md": "Модуль",
    "documentation/example.md": "Описание функции",
    "management/tasks/ROOM-042.md": "Карточка",
  };
  for (const [path, content] of Object.entries(docs)) write(path, content);
  run("update", { dry: true });
  run("update");
  const updated = files();
  for (const path of [...previous, ...additions]) assert.equal(updated[path], read(source(path)), path);
  for (const [path, content] of Object.entries(docs)) assert.equal(updated[path], content, path);
  assert.match(updated[agents], /^До\n<!-- room:start -->.*<!-- room:end -->\nПосле\n$/s);
  assert.ok(updated[agents].includes("(.room/workflows/documentation.md)"));
  assert.ok(updated[agents].includes("management/tasks/ROOM-NNN.md"));
  assert.equal(JSON.parse(updated[manifest]).taskPrefix, "ROOM");
  assert.match(updated[rulesList], /- AGENTS\.md/);
  assert.match(updated[docsList], /- \.room\/guide\//);
  run("remove");
  assert.deepEqual(files(), { ...docs, [agents]: "До\nПосле\n" });
});

test("При совпадении пути нового шаблона обновление не меняет ни одного файла", t => {
  const { run, write } = previousInstallation(t);
  write(".room/templates/function.md", "Свой шаблон проекта");
  run("update", { fails: true });
});

test("Повторная установка ничего не меняет, удаление возвращает пустой проект", t => {
  const { run, files, target } = fixture(t);
  run("install");
  const installed = files();
  run("install");
  assert.deepEqual(files(), installed);
  run("remove");
  assert.deepEqual(fs.readdirSync(target("")), [".git"]);
});

test("При совпадении пути установка не меняет ни одного файла", t => {
  const { run, target } = fixture(t);
  fs.mkdirSync(target(".room/workflows"), { recursive: true });
  fs.writeFileSync(target(".room/workflows/task.md"), "Свои инструкции");
  run("install", { fails: true });
});

test("Локальная правка блокирует обновление и удаление целиком", t => {
  const { run, source, target } = fixture(t);
  run("install");
  fs.appendFileSync(target(skill), "\nПравка проекта\n");
  fs.appendFileSync(source(template), "\nНовая версия\n");
  run("update", { fails: true });
  run("remove", { fails: true });
});

test("Изменения блока AGENTS.md нельзя потерять при обновлении или удалении", t => {
  const { run, target } = fixture(t);
  const original = "\uFEFF# Правила без перевода строки";
  fs.writeFileSync(target(agents), original);
  run("install");
  const installed = read(target(agents));
  fs.writeFileSync(target(agents), installed.replace("## Room", "## Мои правила Room"));
  run("update", { fails: true });
  run("remove", { fails: true });
  fs.writeFileSync(target(agents), installed);
  run("update");
  run("remove");
  assert.equal(read(target(agents)), original);
});

test("Установку можно обновить и снять в новом клоне проекта с другими окончаниями строк", t => {
  const { run, git, target, source } = fixture(t);
  fs.writeFileSync(target(agents), "# Правила\n");
  fs.writeFileSync(target("product.txt"), "Данные проекта\n");
  run("install");
  git("-c", "core.autocrlf=input", "add", "--", agents, "product.txt", ".room", skill);
  git("-c", "user.name=Room test", "-c", "user.email=room@example.invalid", "commit", "-qm", "Install Room");
  const clone = target("../clone");
  const bundle = target("../project.bundle");
  git("bundle", "create", bundle, "HEAD", "main");
  git("clone", "-q", "-b", "main", "-c", "core.autocrlf=true", bundle, clone);
  fs.appendFileSync(source(template), "\nНовый раздел\n");
  execFileSync(process.execPath, [source("setup.cjs"), "update"], { cwd: clone });
  assert.match(read(join(clone, template)), /Новый раздел/);
  execFileSync(process.execPath, [source("setup.cjs"), "remove"], { cwd: clone });
  assert.deepEqual(snapshot(clone), { [agents]: "# Правила\r\n", "product.txt": "Данные проекта\r\n" });
});

test("Выбор префикса меняет соглашение и переживает update, карточки и отчёты сохраняются", t => {
  const { run, git, write, files, build } = previousInstallation(t);
  const old = "management/tasks/ROOM-021.md";
  const report = "testing/reports/ROOM-021.md";
  write(old, "# ROOM-021 — Пилот\n- **Состояние** — DONE\n[Отчёт](../../testing/reports/ROOM-021.md)");
  write(report, "[Задача](../../management/tasks/ROOM-021.md)");
  const before = files();
  git("symbolic-ref", "HEAD", "refs/heads/feature");
  const change = { options: ["--task-prefix=TASK"] };
  assert.match(run("update", { ...change, dry: true }), /ROOM → TASK/);
  run("update", change);
  const updated = files();
  assert.equal(JSON.parse(updated[manifest]).taskPrefix, "TASK");
  assert.equal(JSON.parse(updated[manifest]).branch, "main");
  assert.ok(updated[agents].includes("management/tasks/TASK-NNN.md"));
  assert.ok(updated[agents].includes("максимального среди ROOM и TASK"));
  run("update");
  assert.deepEqual(files(), updated);

  write("management/tasks/TASK-022.md", "# TASK-022 — Продолжение\n- **Состояние** — TODO");
  build();
  const mixed = files()[board];
  assert.match(mixed, /Готово <b>1 из 2/);
  assert.match(run("update", { options: ["--task-prefix=ROOM"] }), /TASK → ROOM/);
  run("update");
  const restored = files();
  assert.ok(restored[agents].includes("management/tasks/ROOM-NNN.md"));
  assert.equal(JSON.parse(restored[manifest]).taskPrefix, "ROOM");
  assert.equal(restored[old], before[old]);
  assert.equal(restored[report], before[report]);
  assert.equal(restored[board], mixed);
  run("remove");
  assert.deepEqual(files(), {
    [agents]: "До\nПосле\n", [old]: before[old], [report]: before[report],
    "management/tasks/TASK-022.md": "# TASK-022 — Продолжение\n- **Состояние** — TODO",
  });
});

test("Обновление меняет ветку Room только по явному выбору, сохраняя конфигурацию проекта", t => {
  const { run, git, write, files } = previousInstallation(t);
  const config = '{"development":"room-main","release":"main"}';
  write("room-release.json", config);
  git("symbolic-ref", "HEAD", "refs/heads/room-main");
  run("update");
  assert.equal(JSON.parse(files()[manifest]).branch, "main");
  assert.equal(files()["room-release.json"], config);
  const options = ["--use-current-branch", "--task-prefix=TASK"];
  assert.match(run("update", { options, dry: true }), /main → room-main/);
  run("update", { options });
  const result = files();
  assert.ok(result[agents].includes("`room-main`"));
  assert.equal(JSON.parse(result[manifest]).branch, "room-main");
  assert.equal(JSON.parse(result[manifest]).taskPrefix, "TASK");
  assert.equal(git("symbolic-ref", "HEAD").trim(), "refs/heads/room-main");
  assert.equal(result["room-release.json"], config);
  git("symbolic-ref", "HEAD", "refs/heads/feature");
  run("update");
  assert.deepEqual(files(), result);
  run("remove");
  assert.deepEqual(files(), { [agents]: "До\nПосле\n", "room-release.json": config });
});

test("Установщик сохраняет локальную конфигурацию выпусков и точное имя ветки при одноимённом теге", t => {
  const { run, target, git, files } = fixture(t);
  const config = "Конфигурация проекта";
  fs.writeFileSync(target("room-release.json"), config);
  git("-c", "user.name=Room test", "-c", "user.email=room@example.invalid", "commit", "-qm", "Start", "--allow-empty");
  git("tag", "main");
  run("install", { dry: true });
  run("install");
  assert.equal(files()["room-release.json"], config);
  assert.equal(JSON.parse(files()[manifest]).branch, "main");
  run("remove");
  assert.deepEqual(files(), { "room-release.json": config });
});

test("Команда смены ветки работает только с update и при наличии текущей ветки", t => {
  const { run, git, files } = fixture(t);
  const options = ["--use-current-branch"];
  run("install", { options, fails: true });
  run("install");
  run("remove", { options, fails: true });
  run("update", { options: options.concat(options), fails: true });
  git("-c", "user.name=Room test", "-c", "user.email=room@example.invalid", "commit", "-qm", "Start", "--allow-empty");
  git("switch", "--detach", "-q");
  run("update", { options, fails: true });
  assert.equal(JSON.parse(files()[manifest]).branch, "main");
});

test("Конфликт и локальные правки сборщика не затрагивают настройки и файлы проекта", t => {
  const { run, write, target } = previousInstallation(t);
  write(release, "Свой сборщик");
  run("update", { fails: true });
  fs.unlinkSync(target(release));
  run("update");
  fs.appendFileSync(target(release), "\n// Изменено");
  run("update", { fails: true });
  run("remove", { fails: true });
});

test("Неизвестный или повторный префикс и опция вне update отклоняются до записи", t => {
  const { run } = fixture(t);
  const options = ["--task-prefix=ROOM"];
  run("install", { options, fails: true });
  run("install");
  run("update", { options: ["--task-prefix=BUG"], fails: true });
  run("update", { options: [...options, "--task-prefix=TASK"], fails: true });
  run("remove", { options, fails: true });
});

test("Снимок игнорируется Git, не поставляется, пересобирается и снимается вместе с Room", t => {
  const { run, git, target, source, files, build } = fixture(t);
  fs.writeFileSync(source(board), "Снимок из другой копии");
  run("install");
  assert.equal(files()[board], undefined);
  build();
  build();
  assert.equal(git("check-ignore", board).trim(), board);
  assert.match(files()[board], /Карточек пока нет/);
  fs.unlinkSync(source(generator)); // У получателя остался только установщик.
  assert.match(run("remove", { dry: true }), /- \.room\/board\.html/);
  run("remove");
  assert.deepEqual(fs.readdirSync(target("")), [".git"]);
});

test("При совпадении имён доски обновление прежней установки ничего не меняет", t => {
  const { run, write, target } = previousInstallation(t);
  for (const path of [generator, ".room/.gitignore", board, rulesIndex, docsIndex, ...guides]) {
    write(path, "Файл проекта");
    run("update", { fails: true });
    fs.unlinkSync(target(path));
  }
});

test("Установщик защищает правки генератора, при удалении оставляет изменённый снимок", t => {
  const { run, files, target, build } = fixture(t);
  run("install");
  const saved = files()[generator];
  fs.appendFileSync(target(generator), "\n// локально");
  run("update", { fails: true });
  run("remove", { fails: true });
  fs.writeFileSync(target(generator), saved);
  build();
  fs.appendFileSync(target(board), "Заметка");
  const changed = files()[board];
  assert.match(run("remove"), /Сохраняю изменённый/);
  assert.deepEqual(files(), { [board]: changed });
});

test("Чистая установка готовит все вкладки, сборка читает только местные источники", t => {
  const { run, files, source, target, git, build } = fixture(t);
  for (const file of [rulesList, docsList, rulesIndex, docsIndex]) fs.writeFileSync(source(file), "Чужая копия");
  fs.writeFileSync(target("README.md"), "# Проект\nЛичные заметки");
  const preview = run("install", { dry: true });
  for (const file of [...guides, rulesList, docsList]) assert.ok(preview.includes("+ " + file));
  assert.match(run("install"), /node \.room\/board\.cjs/);
  const initial = files();
  for (const file of [board, rulesIndex, docsIndex]) assert.equal(initial[file], undefined);
  for (const file of [rulesList, docsList, rulesIndex, docsIndex, guides[0]]) assert.ok(initial[agents].includes(file));
  assert.equal(initial[rulesList], "# Источники правил\n\n- AGENTS.md\n- .room/roles/\n- .room/workflows/\n");
  assert.equal(initial[docsList], "# Источники документации\n\n- .room/guide/\n");
  build();
  const built = files();
  for (const file of [rulesIndex, docsIndex]) {
    assert.equal(git("check-ignore", file).trim(), file);
    assert.doesNotMatch(built[file], /Обзор неполный/);
  }
  for (const tab of ["tasks", "rules", "docs"]) assert.ok(built[board].includes('href="#' + tab + '"'));
  assert.match(built[rulesIndex], /## AGENTS.md\n- Room\n- Доска и индексы/);
  assert.match(built[rulesIndex], /## .room\/roles\/developer.md/);
  for (const file of guides) assert.ok(built[docsIndex].includes("## " + file));
  assert.match(built[board], /Строки 2–/);
  assert.doesNotMatch(built[board], /Личные заметки|Чужая копия/);
  const rules = built[board].split('<div id="docs-panel"')[0];
  assert.doesNotMatch(rules, /room:start|room:end/);
  assert.match(run("update"), /node \.room\/board\.cjs/);
  assert.deepEqual(files(), built);
  fs.appendFileSync(source(guides[0]), "\n## Правки руководства\nПроба\n");
  run("update");
  build();
  assert.match(files()[docsIndex], /Правки руководства/);
  fs.unlinkSync(source(generator));
  const removal = run("remove", { dry: true });
  for (const file of [board, rulesList, docsList, rulesIndex, docsIndex]) assert.ok(removal.includes("- " + file));
  run("remove");
  assert.deepEqual(files(), { "README.md": "# Проект\nЛичные заметки" });
});

test("Посторонний текст до заголовка виден в предупреждениях, метки внутри примеров сохранены", t => {
  const { run, target, files, build } = fixture(t);
  run("install");
  const local = "Примечание\n# Пример\n~~~md\n<!-- room:start -->\n<!-- room:end -->\n~~~\n";
  fs.writeFileSync(target(agents), local + read(target(agents)));
  build();
  const html = files()[board];
  assert.match(html, /AGENTS\.md:1.*текст до первого заголовка/);
  assert.match(html, /&lt;!-- room:start --&gt;/);
  assert.match(html, /&lt;!-- room:end --&gt;/);
  assert.match(html, /Строки 8–/);
});

test("Существующие списки остаются у проекта, даже если совпадают с начальными", t => {
  const { run, write, files, build } = previousInstallation(t);
  const existing = {
    [docsList]: "# Справка\n- handbook/\n", "handbook/start.md": "# Своё руководство\nС первого шага",
    [rulesList]: "# Источники правил\n\n- AGENTS.md\n- .room/roles/\n- .room/workflows/\n",
  };
  for (const [file, text] of Object.entries(existing)) write(file, text);
  run("update");
  build();
  assert.match(files()[docsIndex], /handbook\/start\.md/);
  assert.doesNotMatch(files()[docsIndex], /\.room\/guide/);
  run("update");
  run("remove");
  assert.deepEqual(files(), { ...existing, [agents]: "До\nПосле\n" });
});

test("Обновление прежнего генератора принимает уже собранный индекс и защищает чужой файл", t => {
  const { run, files, target, build } = fixture(t);
  run("install");
  const old = JSON.parse(read(target(manifest)));
  delete old.inventories;
  fs.writeFileSync(target(manifest), JSON.stringify(old));
  build();
  const before = files();
  fs.writeFileSync(target(docsIndex), "Чужой файл");
  run("update", { fails: true });
  fs.writeFileSync(target(docsIndex), before[docsIndex]);
  run("update");
  assert.equal(files()[docsIndex], before[docsIndex]);
  run("remove");
  assert.deepEqual(files(), { [docsList]: before[docsList], [rulesList]: before[rulesList] });
});

test("Обновление сохраняет настройку списка и отключение вкладки", t => {
  const { run, files, target, build } = fixture(t);
  run("install");
  build();
  const local = "# Справка\n- manual.md\n";
  fs.writeFileSync(target(docsList), local);
  fs.writeFileSync(target("manual.md"), "# Подсказка\nДля владельца");
  fs.unlinkSync(target(rulesList));
  run("update", { dry: true });
  run("update");
  run("update");
  build();
  const updated = files();
  assert.equal(updated[rulesList], undefined);
  assert.equal(updated[rulesIndex], undefined);
  assert.doesNotMatch(updated[board], /href="#rules"/);
  assert.match(updated[docsIndex], /manual\.md/);
  assert.equal(updated[docsList], local);
  run("remove");
  assert.deepEqual(files(), { [docsList]: local, "manual.md": updated["manual.md"] });
});

test("Установщик сохраняет изменения списков и снимков и защищает местную правку руководства", t => {
  const { run, files, target, build } = fixture(t);
  run("install");
  build();
  const initial = files();
  fs.appendFileSync(target(guides[0]), "\nСвой раздел\n");
  run("update", { fails: true });
  run("remove", { fails: true });
  fs.writeFileSync(target(guides[0]), initial[guides[0]]);
  fs.appendFileSync(target(rulesList), "- my-rules.md\n");
  fs.writeFileSync(target(docsIndex), initial[docsIndex].replaceAll("\n", "\r\n"));
  fs.appendFileSync(target(rulesIndex), "Личное");
  const before = files();
  run("remove", { dry: true });
  run("remove");
  assert.deepEqual(files(), { [rulesList]: before[rulesList], [rulesIndex]: before[rulesIndex], [docsIndex]: before[docsIndex] });
});
