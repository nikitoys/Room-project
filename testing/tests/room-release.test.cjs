"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { dirname, join } = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const cli = join(__dirname, "../../.room/release.cjs");
const version = "v0.1.0";
const binary = Buffer.from([0, 13, 10, 0xff]);
const config = "room-release.json";

function project(t) {
  const tmp = fs.mkdtempSync(join(os.tmpdir(), "room release-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
  const cwd = join(tmp, "project");
  fs.mkdirSync(cwd);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = join(tmp, ".gitconfig");
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const file = path => join(cwd, path);
  const read = path => fs.readFileSync(file(path));
  function write(path, bytes) {
    fs.mkdirSync(dirname(file(path)), { recursive: true });
    fs.writeFileSync(file(path), bytes);
  }
  function commit() {
    git("add", "-A");
    git("commit", "-qm", "Development");
    return git("rev-parse", "HEAD");
  }
  const settings = {
    development: "room-main", release: "calculator-master", tagPrefix: "calculator/",
    files: [{ from: "source/calculator", to: "." }, { from: "documentation/product/intro.md", to: "README.md" }],
    checks: [],
  };
  function configure(overrides = {}) {
    write(config, JSON.stringify({ ...settings, ...overrides }));
    return commit();
  }
  function run(args, fails = false, checksChangeRefs = false) {
    const refs = git("show-ref");
    const index = read(".git/index");
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, fails ? 1 : 0, output);
    if ((fails && !checksChangeRefs) || args.includes("--dry-run")) assert.equal(git("show-ref"), refs);
    assert.deepEqual(read(".git/index"), index);
    return output;
  }
  const apply = (tag = version) => run([tag, "--apply"]);
  const reject = (pattern, args = [version, "--apply"]) => assert.match(run(args, true), pattern);
  git("init", "-q", "-b", settings.development);
  git("config", "user.name", "Room test");
  git("config", "user.email", "test@example.invalid");
  git("config", "core.filemode", "false");
  git("config", "core.autocrlf", "false");
  git("config", "core.symlinks", "false");
  write("source/calculator/index.html", "Первая версия\n");
  write("source/calculator/data/a b.bin", binary);
  write("documentation/product/intro.md", "Справка\n");
  write("management/tasks/TASK-001.md", "Карточка\n");
  write(".gitignore", "checked\n");
  write("check.cjs", 'require("node:fs").writeFileSync("checked", process.argv[2])');
  git("add", "--chmod=+x", "source/calculator/index.html");
  configure();
  return { tmp, file, read, write, git, commit, settings, configure, run, apply, reject };
}

test("Предпросмотр и два выпуска приложения сохраняют данные разработки и заменяют дерево поставки", t => {
  const { git, file, read, write, settings, configure, run, apply, reject, commit } = project(t);
  const { release } = settings;
  git("branch", "master");
  const original = git("rev-parse", "master");
  git("tag", version);
  const argument = "один аргумент & $test";
  const source = configure({ checks: [["node", "check.cjs", argument]] });
  const plan = run([version, "--dry-run"]);
  for (const value of ["calculator/v0.1.0", "room-main", source, release, "+ index.html", "+ README.md", "check.cjs"]) {
    assert.ok(plan.includes(value), plan);
  }
  assert.equal(fs.existsSync(file("checked")), false);
  apply();
  assert.equal(read("checked").toString(), argument);
  const first = git("rev-parse", release);
  assert.equal(git("rev-parse", "calculator/" + version), first);
  assert.equal(git("rev-list", "--parents", "-1", release), first);
  assert.equal(git("ls-tree", "-r", "--name-only", release), "README.md\ndata/a b.bin\nindex.html");
  assert.match(git("ls-tree", release, "index.html"), /^100755 blob /);
  assert.equal(git("rev-parse", release + ":data/a b.bin"), git("rev-parse", "HEAD:source/calculator/data/a b.bin"));
  assert.equal(git("show", release + ":README.md"), "Справка");
  assert.ok(git("log", "-1", "--format=%B", release).includes(source));
  assert.equal(git("rev-parse", "HEAD"), source);
  assert.equal(git("rev-parse", version), original);
  assert.equal(git("rev-parse", "master"), original);
  assert.deepEqual(read("source/calculator/data/a b.bin"), binary);
  reject(/Тег уже существует/);

  fs.unlinkSync(file("source/calculator/data/a b.bin"));
  write("source/calculator/index.html", "Вторая версия\n");
  const next = commit();
  const second = run(["v0.2.0", "--dry-run"]);
  assert.match(second, /~ index.html/);
  assert.match(second, /- data\/a b.bin/);
  assert.match(second, /= README.md/);
  apply("v0.2.0");
  assert.equal(git("rev-parse", "calculator/v0.2.0"), git("rev-parse", release));
  assert.equal(git("rev-parse", release + "^"), first);
  assert.equal(git("ls-tree", "-r", "--name-only", release), "README.md\nindex.html");
  assert.equal(git("show", release + ":index.html"), "Вторая версия");
  assert.equal(git("rev-parse", "HEAD"), next);
  assert.equal(git("branch", "--show-current"), "room-main");
  assert.equal(git("status", "--porcelain"), "");
  configure({ tagPrefix: "other/" });
  reject(/Посторонние/, ["v0.3.0", "--apply"]);
});

test("Переход с общей истории сохраняет master родителем и создаёт тег без префикса", t => {
  const { git, configure, apply } = project(t);
  git("branch", "master");
  const before = git("rev-parse", "master");
  configure({ release: "master", tagPrefix: undefined, files: [{ from: "source/calculator", to: "app" }] });
  apply();
  assert.equal(git("rev-parse", "master^"), before);
  assert.equal(git("rev-parse", version), git("rev-parse", "master"));
  assert.equal(git("ls-tree", "-r", "--name-only", "master"), "app/data/a b.bin\napp/index.html");
  apply("v1.0.0");
  assert.equal(git("rev-parse", "master^"), git("rev-parse", version));
});

test("Отказ при постороннем коммите в ветке выпуска и при занятой ветке в другой копии", t => {
  const { tmp, git, settings, apply, reject } = project(t);
  const { release } = settings;
  apply();
  const copy = join(tmp, "other");
  git("worktree", "add", "--quiet", copy, release);
  const args = ["v0.2.0", "--apply"];
  reject(/занята/, args);
  git("-C", copy, "commit", "--allow-empty", "-qm", "External change");
  git("-C", copy, "switch", "--quiet", "--detach");
  reject(/Посторонние/, args);
});

test("Сборка требует ожидаемую чистую ветку и точные параметры", t => {
  const { git, write, reject } = project(t);
  for (const args of [[], [version], ["1.0.0", "--apply"], [version, "--dry-run", "--apply"]]) reject(/Вызов/, args);
  git("switch", "--quiet", "--detach");
  reject(/Перейди/);
  git("switch", "--quiet", "-c", "feature");
  reject(/Перейди/);
  git("switch", "--quiet", "room-main");
  write("local.txt", "новый файл");
  reject(/чистая/);
  git("add", "local.txt");
  reject(/чистая/);
});

test("Неоднозначная конфигурация и опасные пути не меняют Git", t => {
  const { configure, settings, reject } = project(t);
  for (const options of [{ release: "ROOM-MAIN" }, { checks: ["node"] }, { checks: undefined },
    { checks: [["node", 3]] }, { files: [] }, { tagPrefix: "../escape/" }, { unknown: true }]) {
    configure(options);
    reject(/Room:/);
  }
  const from = settings.files[1].from;
  for (const to of ["", ".", "..", ".Git/config", "/abs", "C:/file", "a\\b", "a//b", "a/../b", "dir. /name"]) {
    configure({ files: [{ from, to }] });
    reject(/путь/);
  }
  configure({ files: [{ from: "absent", to: "." }] });
  reject(/нет файлов/);
  for (const to of ["index.html", "INDEX.HTML", "index.html/file", "data", "Data/b"]) {
    configure({ files: [settings.files[0], { from, to }] });
    reject(/Коллизия/);
  }
});

test("Ссылки и подмодули в выбранном каталоге блокируют выпуск", t => {
  const { git, reject, file } = project(t);
  const path = "source/calculator/link";
  const oid = git("rev-parse", "HEAD:documentation/product/intro.md");
  git("update-index", "--add", "--cacheinfo", "120000", oid, path);
  git("checkout-index", path);
  git("commit", "-qm", "Link");
  reject(/Ссылка или подмодуль/);
  fs.unlinkSync(file(path));
  fs.mkdirSync(file(path));
  git("update-index", "--cacheinfo", "160000", git("rev-parse", "HEAD"), path);
  git("commit", "-qm", "Gitlink");
  reject(/Ссылка или подмодуль/);
});

test("Ошибка проверки и правки во время проверки не создают выпуск", t => {
  const { read, configure, reject } = project(t);
  configure({ checks: [["node", "-e", "process.exit(2)"]] });
  reject(/Не прошла проверка/);
  configure({ checks: [["node", "-e", 'require("node:fs").writeFileSync("dirty", "kept")']] });
  reject(/чистая/);
  assert.equal(read("dirty").toString(), "kept");
});

test("Конфликт имён при создании тега отменяет обновление ветки целиком", t => {
  const { git, reject } = project(t);
  git("tag", "calculator");
  reject(/calculator/);
});

test("Появившаяся во время проверок целевая ветка остаётся на месте", t => {
  const { git, settings, configure, run } = project(t);
  const source = configure({ checks: [["git", "branch", settings.release]] });
  const result = run([version, "--apply"], true, true);
  assert.match(result, /изменилась/);
  assert.equal(git("rev-parse", settings.release), source);
  assert.equal(git("tag", "-l"), "");
});
