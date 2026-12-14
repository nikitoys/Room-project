"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { join } = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const skill = ".agents/skills/room/SKILL.md";
const template = ".room/templates/task.md";
const agents = "AGENTS.md";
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
  for (const path of ["setup.cjs", ".room", skill]) {
    fs.cpSync(join(__dirname, "../..", path), source(path), { recursive: true });
  }
  fs.mkdirSync(source("source/calculator"), { recursive: true });
  fs.writeFileSync(source("source/calculator/index.html"), "Пример");

  function run(action, { dry = false, fails = false } = {}) {
    const before = snapshot(cwd);
    const args = [source("setup.cjs"), action];
    if (dry) args.push("--dry-run");
    const result = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status === 0, !fails, action + "\n" + result.stderr + result.stdout);
    if (dry || fails) assert.deepEqual(snapshot(cwd), before);
  }
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
  return { run, source, target, git, files: () => snapshot(cwd) };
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
  assert.equal(JSON.parse(installed[".room/installation.json"]).branch, "main");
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
  git("clone", "--no-hardlinks", "-q", "-c", "core.autocrlf=true", ".", clone);
  fs.appendFileSync(source(template), "\nНовый раздел\n");
  execFileSync(process.execPath, [source("setup.cjs"), "update"], { cwd: clone });
  assert.match(read(join(clone, template)), /Новый раздел/);
  execFileSync(process.execPath, [source("setup.cjs"), "remove"], { cwd: clone });
  assert.deepEqual(snapshot(clone), { [agents]: "# Правила\r\n", "product.txt": "Данные проекта\r\n" });
});
