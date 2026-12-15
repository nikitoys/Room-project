"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { dirname, join } = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");

function fixture(t) {
  const temp = fs.mkdtempSync(join(os.tmpdir(), "room board-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));
  const cwd = join(temp, "Проект & тест");
  const path = name => join(cwd, name);
  const read = name => fs.readFileSync(path(name), "utf8");
  function write(name, text) {
    fs.mkdirSync(dirname(path(name)), { recursive: true });
    fs.writeFileSync(path(name), text);
  }
  write(".room/board.cjs", fs.readFileSync(join(__dirname, "../../.room/board.cjs")));
  function build(error) {
    const result = spawnSync(process.execPath, [".room/board.cjs"], { cwd, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, error ? 1 : 0, result.stderr);
    if (error) assert.match(result.stderr, error);
    return read(".room/board.html");
  }
  return { path, read, write, build };
}

function lane(html, state) {
  return html.match(new RegExp('data-state="' + state + '"(.*?)</section>', "s"))[1];
}

test("Доска без карточек открывается автономно, скрипт разрешён по контрольной сумме", t => {
  const { build } = fixture(t);
  const html = build();
  assert.match(html, /Карточек пока нет/);
  assert.match(html, /Проект &amp; тест/);
  assert.match(html, /Готово <b>0 из 0/);
  assert.equal(html.match(/<section /g).length, 4);
  const script = html.match(/<script>(.*)<\/script>/s)[1];
  const digest = createHash("sha256").update(script).digest("base64");
  assert.ok(html.includes("script-src 'sha256-" + digest + "'"));
  assert.doesNotMatch(html, /\bsrc=|https?:\/\//);
});

test("Пример v1, переход в REVIEW на диске и ссылки от исходной карточки", t => {
  const { build, write, read } = fixture(t);
  write("management/tasks/TASK-011.md", "# TASK-011 — Экспорт\n- **Состояние** — DONE");
  const report = "testing/reports/TASK-012.md";
  write(report, "[Задача](../../management/tasks/TASK-012.md)");
  write("architecture/contracts/export.md", "Контракт");
  write("architecture/decisions/ADR-001.md", "Решение");
  write("architecture/modules/Мой модуль.md", "Модуль");
  const path = "management/tasks/TASK-012.md";
  const card = `# TASK-012 — Показать заголовки пустого экспорта

- **Состояние** — TODO
- **Исполнитель** — свободно
- **Приоритет и зависимости** — обычный, после [TASK-011](TASK-011.md)
- **Резерв** — нет

## Передача

[Отчёт](../../testing/reports/TASK-012.md) и [контракт](../../architecture/contracts/export.md)
[Решение](../../architecture/decisions/ADR-001.md#design)
[Модуль](../../architecture/modules/Мой%20модуль.md)
[Код](../../src/example.ts#L99)

## Результат

Пустой экспорт содержит заголовки.`;
  write(path, card);
  const initial = build();
  assert.match(initial, /Готово <b>1 из 2/);
  assert.match(lane(initial, "DONE"), /aria-controls="TASK-011"/);
  const todo = lane(initial, "TODO");
  assert.match(todo, /aria-controls="TASK-012"/);
  assert.match(todo, /после <a href="#TASK-011" data-task="TASK-011">/);
  assert.doesNotMatch(todo, /class="reserve"|class="warning"/);
  assert.ok(todo.includes('href="../' + report + '"'));
  assert.ok(todo.includes('href="../architecture/contracts/export.md"'));
  assert.ok(todo.includes('href="../architecture/decisions/ADR-001.md#design"'));
  assert.ok(todo.includes('href="../architecture/modules/' + encodeURIComponent("Мой модуль.md") + '"'));
  assert.match(todo, /Пустой экспорт содержит заголовки/);
  assert.doesNotMatch(todo, /href="[^"]*example\.ts/);
  assert.match(todo, /example\.ts#L99/);
  assert.equal(read(path), card);

  const revised = card.replace("TODO", "REVIEW").replace("свободно", "Иван").replace("нет", "src/export");
  write(path, revised);
  const next = build();
  assert.doesNotMatch(lane(next, "TODO"), /TASK-012/);
  const review = lane(next, "REVIEW");
  assert.match(review, /aria-controls="TASK-012"/);
  assert.match(review, /class="reserve">Резерв · src\/export/);
  assert.match(review, /data-owner="Иван"/);
  assert.equal(read(path), revised);
  assert.equal(read(report), "[Задача](../../management/tasks/TASK-012.md)");
});

test("Различает префиксы и длинные номера, показывает границы и условия старой карточки", t => {
  const { build, write } = fixture(t);
  write("management/tasks/ROOM-003.md", "\uFEFF# ROOM-003 — Старый формат\r\n"
    + "- **Состояние** — IN_PROGRESS\r\n- **Приоритет и зависимости** — после приёмки TASK-003\r\n"
    + "## Зачем и границы\r\nТолько engine.js");
  write("management/tasks/TASK-003.md", "# TASK-003 — Второй\n- **Состояние** — DONE");
  write("management/tasks/TASK-1000.md", "# TASK-1000 — Очередь\n- **Состояние** — TODO");
  write("management/tasks/README.md", "Не карточка");
  const html = build();
  assert.match(html, /Готово <b>1 из 3/);
  const active = lane(html, "IN_PROGRESS");
  assert.match(active, /Только engine\.js/);
  assert.match(active, /после приёмки <a href="#TASK-003"/);
  assert.match(lane(html, "DONE"), /id="TASK-003"/);
  assert.match(lane(html, "TODO"), /id="TASK-1000"/);
});

test("Разметка, пропущенный или неизвестный статус и небезопасные ссылки видны без исполнения", t => {
  const { build, write, path } = fixture(t);
  write("../outside/doc.md", "Вне проекта");
  fs.symlinkSync(path("../outside"), path("alias"), "junction");
  const links = [
    "../../../outside/doc.md", "%2e%2e/%2e%2e/%2e%2e/outside/doc.md",
    "../../alias/doc.md", "../../missing.md", "https://example.invalid/x.md",
    "file:///etc/x.md", "javascript:alert(1)", "//host/a.md", "C:\\file.md",
    "..%5c..%5c..%5coutside%5cdoc.md", "%252e%252e%252fdoc.md",
  ];
  write("management/tasks/TASK-013.md", "# TASK-013 — </title><script>danger()</script>\n"
    + "- **Состояние** — PAUSED\n- **Исполнитель** — \"><img src=x>\n"
    + "## Передача\n</script><script>evil()</script>\n" + links.map(url => "[Тест](" + url + ")").join("\n"));
  write("management/tasks/ROOM-014.md", "# ROOM-014 — Без статуса");
  const html = build();
  const issues = lane(html, "UNKNOWN");
  assert.match(issues, /Неизвестное состояние — PAUSED/);
  assert.match(issues, /Неизвестное состояние — не указано/);
  assert.match(issues, /&lt;script&gt;evil\(\)&lt;\/script&gt;/);
  assert.match(issues, /&quot;&gt;&lt;img src=x&gt;/);
  assert.equal(html.match(/<script>/g).length, 1);
  assert.equal(html.match(/ссылка недоступна/g).length, links.length);
  assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]), [
    "../management/tasks/ROOM-014.md", "../management/tasks/TASK-013.md",
  ]);
  assert.doesNotMatch(lane(html, "TODO"), /TASK-013|ROOM-014/);
});

test("Ошибки чтения и каталог-ссылка не портят предыдущий снимок, чужой HTML не заменяется", t => {
  const { build, write, path, read } = fixture(t);
  const before = build();
  write("management/tasks/ROOM-001.md", Buffer.from([0xff]));
  assert.equal(build(/UTF-8/), before);
  assert.deepEqual(fs.readFileSync(path("management/tasks/ROOM-001.md")), Buffer.from([0xff]));
  fs.renameSync(path("management"), path("../outside"));
  fs.symlinkSync(path("../outside"), path("management"), "junction");
  assert.equal(build(/каталог без ссылок/), before);
  write(".room/board.html", "Своя доска");
  assert.equal(build(/Сохраните свой файл/), "Своя доска");
  assert.equal(read(".room/board.html"), "Своя доска");
});
