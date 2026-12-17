"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");

test("Установленный сборщик выпускает только калькулятор и его инструкцию", t => {
  const cwd = fs.mkdtempSync(join(os.tmpdir(), "room calculator-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(__dirname, "../..");
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  delete env.NODE_TEST_CONTEXT; // В checks запускается отдельный набор тестов.
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = join(cwd, ".git", "config-global");
  const run = (command, ...args) => execFileSync(command, args, { cwd, env, encoding: "utf8" }).trim();
  const git = (...args) => run("git", ...args);
  git("init", "-q", "-b", "master");
  git("config", "user.name", "Room test");
  git("config", "user.email", "room@example.invalid");
  const guide = "documentation/product/README.md";
  const checks = ["testing/tests/calculator.test.cjs", "testing/tests/percent.test.cjs"];
  for (const file of ["room-release.json", "source/calculator", guide, ...checks]) {
    fs.cpSync(join(root, file), join(cwd, file), { recursive: true });
  }
  const config = JSON.parse(fs.readFileSync(join(cwd, "room-release.json"), "utf8"));
  assert.deepEqual(config.checks, [["node", "--test", ...checks]]);
  run(process.execPath, join(root, "setup.cjs"), "install");
  fs.writeFileSync(join(cwd, "README.md"), "Инструкция для разработчика");
  git("add", ".");
  git("commit", "-qm", "Prepare calculator");
  const head = git("rev-parse", "HEAD");
  const release = mode => run(process.execPath, ".room/release.cjs", "v0.1.0", mode);
  assert.match(release("--dry-run"), /calculator\/v0\.1\.0/);
  assert.equal(git("branch", "--format=%(refname:short)"), "master");
  assert.equal(git("tag", "--list"), "");
  release("--apply");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("status", "--porcelain"), "");
  const target = "calculator-master";
  assert.equal(git("rev-parse", "refs/tags/calculator/v0.1.0"), git("rev-parse", target));
  const names = ["README.md", "app.js", "engine.js", "index.html", "style.css"];
  assert.deepEqual(git("ls-tree", "-r", "--name-only", target).split("\n"), names);
  for (const name of names) {
    const source = name === "README.md" ? guide : "source/calculator/" + name;
    assert.equal(git("rev-parse", target + ":" + name), git("rev-parse", head + ":" + source));
  }
});
