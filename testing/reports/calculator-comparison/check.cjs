// node check.cjs "path/to/engine.js" ["another/engine.js"]
// Проверяем только открытый API. Форматирование сравниваем отдельно от чисел.
"use strict";
const path = require("node:path");
const assert = require("node:assert/strict");

function checkEngine(file) {
  const create = require(path.resolve(file));
  const results = {};
  function test(group, name, fn) {
    const row = results[group] ??= { passed: 0, total: 0, examples: [] };
    row.total++;
    try {
      fn(create());
      row.passed++;
    } catch (e) {
      if (row.examples.length < 5) row.examples.push([name, e.message.slice(0, 180)]);
    }
  }
  function type(calc, keys) {
    for (const key of keys) {
      const state = calc.press(key);
      assert.deepEqual(calc.read(), state);
    }
    return calc.read();
  }
  function value(calc, keys, expected) {
    const s = type(calc, keys);
    assert.equal(s.error, "");
    assert.equal(typeof s.value, "string");
    assert.ok(s.value.trim());
    assert.equal(Number(s.value), Number(expected));
    if (keys.at(-1) === "=") {
      assert.match(s.expression, /=\s*$/);
      assert.equal(s.pending, "");
    }
  }
  function cases(group, examples) {
    for (const [seq, expected] of examples) {
      test(group, JSON.stringify(seq), calc => value(calc, seq, expected));
    }
  }

  cases("contract", [
    ["12.5+0.75=", 13.25], ["0.1+0.2=", 0.3], ["2+3*4=", 20],
    ["200+10%=", 220], ["200-10%=", 180], ["200*10%=", 20],
    ["200/10%=", 2000], ["25%", 0.25]
  ]);
  test("contract", "7+3==", c => {
    value(c, "7+3=", 10);
    value(c, "=", 13);
  });
  test("contract", "8/0=9/3=", c => {
    assert.match(type(c, "8/0=").error, /[а-яё]/i);
    value(c, "9/3=", 3);
  });

  cases("controls", [
    ["10-3===", 1], ["8+*3=", 24], ["4-9=", -5],
    [["1","2","back","3","+","2","="], 15],
    [["2","sign","*","4","="], -8],
    [["8","+","2","sign","="], 6],
    [["1","+","9","clear","2","*","3","="], 6],
    ["2.2.5+1=", 3.25], ["1+1=5+2=", 7],
    ["5+5=/2=", 5], ["80-12.5%=", 70], ["200+10%=*2=", 440],
    ["0.000123456789012", 0.000123456789012]
  ]);
  test("controls", "12 significant digits", c => {
    value(c, "123456789012", 123456789012);
    const s = c.press("3");
    assert.ok(s.error || Number(s.value) === 123456789012);
  });
  test("controls", "recall", c => {
    const saved = type(c, "7*6=").value;
    value(c, "9+1=", 10);
    assert.equal(Number(c.recall(saved).value), 42);
    value(c, "+8=", 50);
  });
  test("controls", "independent instances", c => {
    const other = create();
    type(c, "12+");
    value(other, "4*2=", 8);
    value(c, "3=", 15);
  });
  test("controls", "expression", c => {
    const s = type(c, "12.5+");
    assert.equal(s.pending, "+");
    assert.equal(s.expression.replace(/\s/g,""), "12,5+");
    const result = type(c, "3=");
    assert.equal(result.expression.replace(/\s/g,""), "12,5+3=");
  });
  test("controls", "division by zero percent", c => {
    assert.ok(type(c, "200/0%=").error);
    value(c, "1+2=", 3);
  });

  cases("precision", [
    ["5/3*3=", 5], ["1/6*3-0.5=", 0], ["1/3*3=", 1],
    ["123456789012+0.01-123456789012=", 0.01],
    ["1000.1-1000=", 0.1], ["0.1+0.2-0.3=", 0],
    ["1/3+50%*2-1=", 0], ["0.07*100=", 7]
  ]);

  // Точное ожидаемое значение известно заранее, без дробных промежуточных вычислений.
  for (let a = 1; a <= 25; a++) {
    for (let b = 1; b <= 40; b++) {
      const seq = a + "/" + b + "*" + b + "=";
      test("roundTrip", seq, c => value(c, seq, a));
    }
  }
  for (const cents of [1, 5, 7, 10, 29, 99, 125, 499, 1299, 34785]) {
    for (let rate = 1; rate <= 50; rate++) {
      const seq = (cents / 100).toFixed(2) + "-" + rate + "%=";
      test("discount", seq, c => value(c, seq, cents * (100 - rate) / 10000));
    }
  }
  return results;
}

for (const file of process.argv.slice(2)) {
  const result = checkEngine(file);
  console.log(JSON.stringify({ file, result }, null, 2));
  if (Object.values(result).some(row => row.passed !== row.total)) process.exitCode = 1;
}
