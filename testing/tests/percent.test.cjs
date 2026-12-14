"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const createCalculator = require("../../source/calculator/engine.js");

function enter(calc, keys) {
  for (const key of keys) calc.press(key);
  return calc.read();
}

for (const [keys, caption, pending, part, result] of [
  ["200+10%", "200 + 10 %", "+", "20", "220"],
  ["200-10%", "200 − 10 %", "-", "20", "180"],
  ["200*10%", "200 × 10 %", "*", "0.1", "20"],
  ["200/10%", "200 ÷ 10 %", "/", "0.1", "2000"],
  ["25%", "25 %", "", "0.25", "0.25"],
  ["80-12.5%", "80 − 12,5 %", "-", "10", "70"],
]) {
  test(caption + " = " + result, () => {
    const calc = createCalculator();
    assert.deepEqual(enter(calc, keys), {
      value: part, expression: caption, pending, error: "",
    });
    assert.deepEqual(calc.press("="), {
      value: result, expression: caption + " =", pending: "", error: "",
    });
  });
}

test("Цепочка продолжается сразу после процента и после равно", () => {
  const calc = createCalculator();
  assert.equal(enter(calc, "200+10%*2=").value, "440");
  assert.equal(enter(calc, "-25%=").value, "330");
  assert.equal(enter(calc, "25%*80=").value, "20");
});

test("Доля вычисляется из точной дроби, включая результат после равно", () => {
  assert.equal(enter(createCalculator(), "1/3+50%*2-1=").value, "0");
  assert.equal(enter(createCalculator(), "5/3=%*300=").value, "5");
});

test("Повторное равно прибавляет ту же сумму, отдельный процент сбрасывает повтор", () => {
  const calc = createCalculator();
  assert.deepEqual(enter(calc, "200+10%=="), {
    value: "240", expression: "220 + 20 =", pending: "", error: "",
  });
  assert.deepEqual(enter(calc, "%="), {
    value: "2.4", expression: "240 % =", pending: "", error: "",
  });
});

test("Процент можно сменить на отрицательный или заменить вводом числа", () => {
  const calc = createCalculator();
  enter(calc, "200+10%");
  calc.press("sign");
  assert.deepEqual(calc.press("="), {
    value: "180", expression: "200 + −10 % =", pending: "", error: "",
  });
  assert.deepEqual(enter(calc, "200+10%5="), {
    value: "205", expression: "200 + 5 =", pending: "", error: "",
  });
});

test("Сброс и восстановление очищают незавершённый процент", () => {
  const calc = createCalculator();
  for (const keys of ["25%", "200-10%"]) {
    enter(calc, keys);
    assert.deepEqual(calc.press("clear"), createCalculator().read());
    assert.deepEqual(calc.press("="), createCalculator().read());
    enter(calc, keys);
    calc.recall("50");
    assert.equal(enter(calc, "+10%=").value, "55");
    calc.press("clear");
  }
});

test("Деление на нулевой процент даёт ошибку без записи в историю", () => {
  const calc = createCalculator();
  const state = enter(calc, "200/0%=");
  assert.match(state.error, /ноль/);
  assert.equal(state.expression, "");
  assert.equal(state.pending, "");
  assert.equal(enter(calc, "50%=").value, "0.5");
});
