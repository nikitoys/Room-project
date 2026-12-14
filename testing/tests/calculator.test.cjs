"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const createCalculator = require("../../source/calculator/engine.js");

const initial = { value: "0", expression: "", error: "", pending: "" };

function enter(calc, keys) {
  for (const key of keys) calc.press(key);
  return calc.read();
}

test("Снимки независимы друг от друга и от других экземпляров", () => {
  const calc = createCalculator();
  assert.deepEqual(calc.read(), initial);
  const snapshot = calc.press("5");
  snapshot.value = "99";
  assert.equal(calc.read().value, "5");
  assert.deepEqual(createCalculator().read(), initial);
});

test("Десятичный ввод и русская подпись до и после равно", () => {
  const calc = createCalculator();
  assert.deepEqual(enter(calc, "12.5+"), {
    value: "12.5", expression: "12,5 +", pending: "+", error: "",
  });
  assert.deepEqual(enter(calc, "0.75"), {
    value: "0.75", expression: "12,5 +", pending: "+", error: "",
  });
  assert.deepEqual(calc.press("="), {
    value: "13.25", expression: "12,5 + 0,75 =", pending: "", error: "",
  });
});

for (const [keys, expected] of [
  ["0.1+0.2=", "0.3"],
  ["0.1+0.2-0.3=", "0"],
  ["1000.1-1000=", "0.1"],
  ["99999999999.9-99999999999=", "0.9"],
  ["1/3*3=", "1"],
  ["5/3*3=", "5"],
  ["1/6*3-0.5=", "0"],
  ["5/3=*3=", "5"],
  ["5/3==*9=", "5"],
  ["5/3=*=*9=", "25"],
  ["999999999999+0.001-999999999999=", "0.001"],
  ["1/100000*0.0000000001=", "1e-15"],
  ["2+3*4=", "20"],
  ["8+*2=", "16"],
  ["7-10=", "-3"],
]) {
  test(keys + expected, () => {
    const result = enter(createCalculator(), keys);
    assert.equal(result.error, "");
    assert.equal(result.value, expected);
  });
}

test("Повторное равно повторяет последнее действие, цифра начинает заново", () => {
  const calc = createCalculator();
  assert.equal(enter(calc, "7+3=").value, "10");
  assert.deepEqual(calc.press("="), {
    value: "13", expression: "10 + 3 =", error: "", pending: "",
  });
  assert.deepEqual(calc.press("4"), { ...initial, value: "4" });
  assert.equal(calc.press("=").value, "4");
});

test("От результата можно продолжить новой операцией", () => {
  const calc = createCalculator();
  assert.equal(enter(calc, "4*3=/2=").value, "6");
  assert.equal(calc.press("=").value, "3");
});

test("Деление на ноль прерывает цепочку, цифра снимает ошибку", () => {
  const calc = createCalculator();
  for (const keys of ["8/0=", "8/0+"]) {
    calc.press("clear");
    const state = enter(calc, keys);
    assert.match(state.error, /ноль/);
    assert.equal(state.pending, "");
    assert.equal(state.expression, "");
    assert.deepEqual(calc.press("9"), { ...initial, value: "9" });
    assert.equal(enter(calc, "/3=").value, "3");
  }
});

test("Знак меняется у первого числа, второго числа и результата", () => {
  const calc = createCalculator();
  enter(calc, "12");
  assert.equal(calc.press("sign").value, "-12");
  calc.press("/");
  calc.press("sign");
  assert.deepEqual(enter(calc, "4="), {
    value: "3", expression: "−12 ÷ −4 =", error: "", pending: "",
  });
  assert.deepEqual(calc.press("sign"), { ...initial, value: "-3" });
  assert.equal(enter(calc, "+1=").value, "-2");
});

test("Смена знака сохраняет точную дробь после равно", () => {
  const calc = createCalculator();
  enter(calc, "5/3=");
  calc.press("sign");
  assert.equal(enter(calc, "*3=").value, "-5");
  assert.equal(enter(calc, "+5=").value, "0");
});

test("Удаление исправляет ввод, в том числе последний разряд и точку", () => {
  const calc = createCalculator();
  enter(calc, "3+1.5");
  assert.equal(calc.press("back").value, "1.");
  assert.equal(calc.press("back").value, "1");
  calc.press("sign");
  assert.equal(calc.press("back").value, "0");
  assert.equal(enter(calc, "2=").value, "5");
});

test("Повторные точки и лишние цифры отбрасываются", () => {
  const calc = createCalculator();
  assert.equal(enter(calc, "000...00.1234567890123").value, "0.00123456789012");
  calc.press("clear");
  assert.equal(enter(calc, "1234567890123456").value, "123456789012");
  calc.press("back");
  assert.equal(calc.press("8").value, "123456789018");
  calc.press("clear");
  assert.ok(enter(calc, "." + "0".repeat(100)).value.length <= 25);
});

test("Сброс очищает активную операцию, повтор и ошибку", () => {
  const calc = createCalculator();
  for (const keys of ["7+", "7+3=", "7/0="]) {
    enter(calc, keys);
    assert.deepEqual(calc.press("clear"), initial);
    assert.deepEqual(calc.press("="), initial);
  }
});

test("Восстановление из истории начинает новый расчёт", () => {
  const calc = createCalculator();
  const saved = enter(calc, "1.5-3=").value;
  assert.deepEqual(calc.recall(saved), { ...initial, value: "-1.5" });
  assert.equal(calc.press("=").value, "-1.5");
  assert.equal(enter(calc, "*2=").value, "-3");
  calc.press("+");
  assert.deepEqual(calc.recall("1e-8"), { ...initial, value: "1e-8" });
  assert.equal(enter(calc, "+0.00000002=").value, "3e-8");
});

test("Большие числитель и знаменатель не вызывают переполнение самой дроби", () => {
  const calc = createCalculator();
  const part = enter(calc, "1" + "*999999999998/999999999999".repeat(27) + "=");
  assert.equal(part.error, "");
  assert.equal(part.value, "0.999999999973");
  const result = enter(calc, "*999999999999/999999999998".repeat(27) + "=");
  assert.equal(result.error, "");
  assert.equal(result.value, "1");
});

test("Граница диапазона остаётся числом, переполнение даёт ошибку", () => {
  const calc = createCalculator();
  calc.recall(String(Number.MAX_VALUE));
  assert.equal(enter(calc, "*1=").value, String(Number.MAX_VALUE));
  assert.ok(enter(calc, "*2=").error);
  assert.deepEqual(calc.press("."), { ...initial, value: "0." });
});
