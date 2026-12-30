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

const sources = ".room/rules-sources.md";
const index = ".room/rules-index.md";

test("Один список разделов для доски и индекса, в том числе введение и вложенные примеры", t => {
  const { build, write, read, path } = fixture(t);
  write("AGENTS.md", "# Введение\nПрочти [описание](docs/help.md).\n## Процесс\nТекст\n### Шаг\nУсловие");
  write("docs/help.md", "# Справка\nЗапись вне обзора");
  write("roles/inside/more.md", "# Вложенное\nЗапись вне обзора");
  write("roles/one.md", "# Роль\n\n## Этап\n~~~~md\n## Не правило\n~~~\n# Образец\n~~~~\n"
    + "```\n## Ещё пример\n```\nКонец примера\n## Завершение\nПеред `DONE` проверь результат.");
  assert.doesNotMatch(build(), /Введение|id="rule-panel"/);
  assert.ok(!fs.existsSync(path(index)));
  write(sources, "# Источники правил\n\n- AGENTS.md\n- roles/\n- roles/one.md\n");
  const html = build();
  const entries = ["Введение", "Процесс", "Этап", "Завершение"];
  assert.deepEqual([...read(index).matchAll(/^- (.+)$/gm)].map(m => m[1]), entries);
  assert.deepEqual([...html.matchAll(/<button type="button" aria-controls="part-\d+">(.+?)<\/button>/g)].map(m => m[1]), entries);
  assert.match(read(index), /## AGENTS.md\n- Введение\n- Процесс\n\n## roles\/one.md/);
  assert.doesNotMatch(read(index), /Условие|Справка|Описание|Конец примера|DONE/);
  assert.doesNotMatch(html, /Запись вне обзора|Проверьте источники/);
  assert.match(html, /href="\.\.\/docs\/help\.md"/);
  assert.match(html, /href="\.\.\/roles\/one\.md#/);
  const parts = [...html.matchAll(/<section class="reading".*?<\/section>/gs)].map(m => m[0]);
  assert.equal(parts.length, entries.length);
  assert.match(parts[1], /<h3>Шаг<\/h3>\s*<p>Условие/);
  assert.match(parts[2], /## Не правило.*# Образец.*## Ещё пример.*Конец примера/s);
  assert.doesNotMatch(parts[2], /DONE/);
  assert.match(parts[3], /Перед <code>DONE<\/code>/);
});

test("Индекс и доска следуют за изменениями файлов, текста и списка мест", t => {
  const { build, write, read, path } = fixture(t);
  write(sources, "- rules/");
  write("rules/a.md", "# Первое\nТекст один");
  build();
  const first = read(index);
  write("rules/a.md", "# Первое\nТекст два");
  assert.match(build(), /Текст два/);
  assert.equal(read(index), first);
  write("rules/b.md", "# Второе\nТекст три");
  write("rules/a.md", "# Переименовано\nТекст два");
  assert.doesNotMatch(build(), /Первое/);
  assert.match(read(index), /Переименовано.*Второе/s);
  fs.renameSync(path("rules/a.md"), path("moved.md"));
  fs.unlinkSync(path("rules/b.md"));
  write(sources, "- moved.md\n- rules/");
  write("rules/c.md", "# Третье\nТекст четыре");
  assert.doesNotMatch(build(), /rules\/[ab]\.md|Второе/);
  assert.match(read(index), /## moved\.md\n- Переименовано.*Третье/s);
  write(sources, "- moved.md");
  assert.doesNotMatch(build(), /Третье|Текст четыре/);
  assert.doesNotMatch(read(index), /rules\/|Третье/);
  fs.unlinkSync(path(index));
  fs.unlinkSync(path(".room/board.html"));
  assert.match(build(), /Переименовано/);
  assert.match(read(index), /Переименовано/);
});

test("Ошибки отдельных источников видны рядом с доступными правилами и задачами", t => {
  const { build, write, read, path } = fixture(t);
  write("management/tasks/ROOM-008.md", "# ROOM-008 — Пилот\n- **Состояние** — REVIEW");
  write("../outside/bad.md", "# Чужое\nСкрытый текст");
  fs.linkSync(path("../outside/bad.md"), path("link.md"));
  write(sources, "- ../outside/bad.md\n- link.md\n- absent.md\n- bad.md\n- rules.md\n- /abs.md\n- C:\\bad.md");
  write("bad.md", Buffer.from([0xff]));
  write("rules.md", "# Правило\nТекст <script>test()</script>\n## Правило\nДругой текст\n~~~\n## Код");
  const html = build();
  assert.match(lane(html, "REVIEW"), /Пилот/);
  assert.match(html, /rules-sources\.md:1.*неверный путь/);
  assert.match(html, /без ссылок — link\.md/);
  assert.match(html, /без ссылок — absent\.md/);
  assert.match(html, /UTF-8 — bad\.md/);
  assert.match(html, /rules\.md:3 — повтор заголовка/);
  assert.match(html, /rules\.md:5 — не закрыт блок кода/);
  assert.match(html, /Текст &lt;script&gt;test\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /Скрытый текст|<script>test\(\)/);
  assert.match(read(index), /Обзор неполный/);
  assert.doesNotMatch(read(index), /Чужое|Код/);
});

test("Коллизии и сбой до публикации сохраняют обе прежние версии", t => {
  const { build, write, read, path } = fixture(t);
  write(sources, "- AGENTS.md");
  write("AGENTS.md", "# Первое\nТекст");
  const board = build(), original = read(index);
  write("AGENTS.md", "# Второе\nТекст");
  write(index, "Личные записи");
  assert.equal(build(/Сохраните свой файл .*rules-index\.md/), board);
  assert.equal(read(index), "Личные записи");
  write(index, original);
  write(".room/board.html", "Своя доска");
  assert.equal(build(/Сохраните свой файл .*board\.html/), "Своя доска");
  assert.equal(read(index), original);
  assert.ok(!fs.readdirSync(path(".room")).some(name => name.endsWith(".tmp")));
});

test("Без списка источников убирается только нетронутый индекс Room", t => {
  const { build, write, read, path } = fixture(t);
  write(sources, "- AGENTS.md");
  write("AGENTS.md", "# Правило\nТекст");
  write("management/tasks/ROOM-008.md", "# ROOM-008 — Пилот\n- **Состояние** — REVIEW");
  const board = build(), original = read(index);
  fs.unlinkSync(path(sources));
  const tasks = build();
  assert.doesNotMatch(tasks, /id="rule-panel"/);
  assert.match(lane(tasks, "REVIEW"), /Пилот/);
  assert.ok(!fs.existsSync(path(index)));
  for (const own of ["Свои записи", original + "Заметка", "\uFEFF" + original, board]) {
    write(index, own);
    assert.match(lane(build(), "REVIEW"), /Пилот/);
    assert.equal(read(index), own);
  }
  write(index, original);
  fs.linkSync(path(index), path("copy.md"));
  build();
  assert.equal(read(index), original);
});

test("При отключении списка сбой публикации доски возвращает индекс", t => {
  const { build, write, read, path } = fixture(t);
  write(sources, "- AGENTS.md");
  write("AGENTS.md", "# Раздел\nТекст");
  const board = build(), original = read(index);
  fs.unlinkSync(path(sources));
  write("fail.cjs", `const fs = require("node:fs"), rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === ".room/board.html") throw Error("Сбой публикации HTML");
      rename(from, to);
    };`);
  const run = spawnSync(process.execPath, ["--require", "./fail.cjs", ".room/board.cjs"],
    { cwd: path("."), encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Сбой публикации HTML/);
  assert.equal(read(index), original);
  assert.equal(read(".room/board.html"), board);
  assert.ok(!fs.readdirSync(path(".room")).some(name => name.endsWith(".tmp")));
});

const docsSources = ".room/docs-sources.md";
const docsIndex = ".room/docs-index.md";

test("Документация охватывает подпапки и отдельные файлы, правила остаются отдельно", t => {
  const { build, write, read } = fixture(t);
  write(sources, "- rules/");
  write("rules/main.md", "# Правило\nТолько правило");
  write("rules/nested/hidden.md", "# Исключено\nНе брать");
  write(docsSources, "# Источники документации\n- guides/\n- guides/modules/a.md\n- history.md");
  write("guides/.git/hidden.md", "# Исключено\nНе брать");
  write("guides/modules/a.md", "# Модуль & API\n## Формат\n```md\n# Макет\n## Пример\n```\n"
    + "### Параметры\n[Детали](../../outside.md)\n[Спецификация](https://example.invalid/x)\n"
    + "## Поток\n| Вход | Выход |\n|---|---|\n| Очень длинный текст | Ответ |");
  write("guides/start.md", "# Запуск\nВведение в проект\n## Сборка\nКоманда");
  write("history.md", "Сведения без заголовка");
  write("outside.md", "# Исключено\nНе брать");
  const board = build(), docs = read(docsIndex);
  assert.match(board, /href="#rules".*href="#docs"/);
  assert.match(board, /href="docs-sources\.md".*href="docs-index\.md"/);
  assert.match(docs, /## guides\/modules\/a\.md\n\nМодуль & API\n\n- Формат\n- Поток/);
  assert.deepEqual([...docs.matchAll(/^## (.+)$/gm)].map(m => m[1]), ["guides/modules/a.md", "guides/start.md", "history.md"]);
  const titles = [...docs.matchAll(/^- (.+)$/gm)].map(m => m[1]);
  assert.deepEqual(titles, ["Формат", "Поток", "Введение", "Сборка", "Начало документа"]);
  assert.deepEqual([...board.matchAll(/aria-controls="doc-part-\d+">([^<]+)<\/button>/g)].map(m => m[1]), titles);
  assert.doesNotMatch(docs, /Макет|Пример|Очень длинный текст|Правило|Исключено|Сведения/);
  assert.doesNotMatch(read(index), /Модуль|Запуск|Исключено/);
  const panel = board.split('id="docs-panel"')[1].split("</main>")[0];
  assert.match(panel, /Модуль &amp; API/);
  assert.match(panel, /<pre>.*# Макет.*## Пример.*<\/pre>.*<h3>Параметры/s);
  assert.match(panel, /<table>.*Очень длинный текст.*<\/table>/s);
  assert.match(panel, /Сведения без заголовка/);
  assert.match(panel, /href="\.\.\/outside\.md"/);
  assert.match(panel, /Спецификация \(https:\/\/example\.invalid\/x\)/);
  assert.doesNotMatch(panel, /href="https:|ссылка недоступна|Не брать|Только правило|Проверьте источники/);
});

test("Документация меняется и отключается независимо от правил", t => {
  const { build, write, read, path } = fixture(t);
  write(docsSources, "- guides/\n- archive/");
  write("guides/nested/start.md", "# Первое\nТекст");
  write("archive/x.md", "## Глава\nЕщё текст");
  const initial = build();
  assert.match(initial, /href="#docs"/);
  assert.doesNotMatch(initial, /id="rule-panel"|href="#rules"/);
  assert.ok(!fs.existsSync(path(index)));
  const before = read(docsIndex);
  write("guides/nested/start.md", "# Первое\nОбновление");
  assert.match(build(), /Обновление/);
  assert.equal(read(docsIndex), before);
  fs.renameSync(path("guides/nested/start.md"), path("archive/start.md"));
  fs.unlinkSync(path("archive/x.md"));
  write("guides/new.md", "# Второе\nДополнение");
  write(sources, "- role.md");
  write("role.md", "# Роль\nДействия");
  assert.doesNotMatch(build(), /nested\/start\.md|Глава/);
  assert.match(read(docsIndex), /guides\/new\.md.*Второе.*archive\/start\.md/s);
  const roles = read(index);
  fs.unlinkSync(path(docsSources));
  assert.doesNotMatch(build(), /id="docs-panel"|href="#docs"/);
  assert.equal(read(index), roles);
  assert.ok(!fs.existsSync(path(docsIndex)));
  write(docsIndex, "Личные заметки");
  build();
  assert.equal(read(docsIndex), "Личные заметки");
});

test("Документация пропускает опасные пути и служебные файлы, сообщает об ошибках", t => {
  const { build, write, read, path } = fixture(t);
  write(docsSources, "- docs/\n- ../other.md\n- .git/info.md\n- .room/\n- missing.md");
  write("docs/good.md", "# Инструкция\n<script>bad()</script>\n[Пример](javascript:bad)");
  write("docs/bad.md", Buffer.from([255]));
  write("../other.md", "# Извне\nНепубличный текст");
  fs.linkSync(path("../other.md"), path("docs/linked.md"));
  write("guide.md", "# Правило\nТолько правила");
  write(sources, "- guide.md");
  build();
  const board = build();
  assert.match(board, /без ссылок — docs\/linked\.md/);
  assert.match(board, /UTF-8 — docs\/bad\.md/);
  assert.match(board, /docs-sources\.md:3.*неверный путь/);
  assert.match(board, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(board, /Непубличный текст|<script>bad|href="javascript:/);
  assert.match(read(docsIndex), /Обзор неполный.*Инструкция/s);
  assert.doesNotMatch(read(docsIndex), /\.room\/|Извне|Правило/);
});

test("Коллизия и сбой публикации сохраняют оба индекса и доску", t => {
  const { build, write, read, path } = fixture(t);
  write(docsSources, "- guide.md");
  write(sources, "- role.md");
  write("guide.md", "# Памятка\nСведения");
  write("role.md", "# Роль\nДействия");
  const board = build(), roles = read(index), docs = read(docsIndex);
  write("guide.md", "# Изменение\nСведения");
  write("role.md", "# Правки\nДействия");
  write(docsIndex, "Личные заметки");
  assert.equal(build(/Сохраните свой файл .*docs-index\.md/), board);
  assert.equal(read(docsIndex), "Личные заметки");
  assert.equal(read(index), roles);
  write(docsIndex, docs);
  for (const target of [docsIndex, ".room/board.html"]) {
    write("fail.cjs", `const fs = require("node:fs"), rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (to === "${target}") throw Error("Сбой публикации");
        rename(from, to);
      };`);
    const run = spawnSync(process.execPath, ["--require", "./fail.cjs", ".room/board.cjs"],
      { cwd: path("."), encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Сбой публикации/);
    assert.equal(read(index), roles);
    assert.equal(read(docsIndex), docs);
    assert.equal(read(".room/board.html"), board);
    assert.ok(!fs.readdirSync(path(".room")).some(name => name.endsWith(".tmp")));
  }
});
