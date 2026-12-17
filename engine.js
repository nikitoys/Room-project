"use strict";

function createCalculator() {
  const signs = { "+": "+", "-": "−", "*": "×", "/": "÷" };
  let value = "0";
  let expression = "";
  let pending = "";
  let error = "";
  let left = null;
  let entering = true;
  let repeat = null;
  let percent = null;

  function read() {
    return { value, expression, error, pending };
  }

  function reset() {
    value = "0";
    expression = pending = error = "";
    left = null;
    entering = true;
    repeat = null;
    percent = null;
  }

  function recall(saved) {
    reset();
    const number = Number(saved);
    if (Number.isFinite(number)) {
      value = String(number);
      left = parseDecimal(value);
      entering = false;
    } else {
      error = "Некорректное число";
    }
    return read();
  }

  function label(number) {
    return String(display(number)).replace(".", ",").replace(/-/g, "−");
  }

  function operationLabel() {
    return label(left) + " " + signs[pending];
  }

  function operand() {
    return percent?.amount ?? (entering ? parseDecimal(value) : left);
  }

  function input(key) {
    if (!entering || error) {
      if (!pending) reset();
      else if (percent) {
        percent = null;
        expression = operationLabel();
      }
      value = "0";
      entering = true;
    }
    if (key === ".") {
      if (!value.includes(".")) value += ".";
      return;
    }

    const digits = value.replace(/[-.]/g, "");
    // Ограничиваем также длину ряда нулей после запятой.
    if (digits.replace(/^0+/, "").length >= 12 || digits.length >= 24) return;
    value = value.replace(/^(-?)0$/, "$1") + key;
  }

  function toggleSign() {
    if (percent) {
      const { n, d } = percent.rate;
      applyPercent({ n: -n, d });
      return;
    }
    if (!entering && pending) {
      value = "0";
      entering = true;
    }
    if (!pending) {
      expression = "";
      repeat = null;
    }
    if (!entering) left = { n: -left.n, d: left.d };
    value = value.startsWith("-") ? value.slice(1) : "-" + value;
  }

  // В цепочке храним сокращённую дробь с положительным знаменателем.
  function fraction(n, d) {
    if (d < 0n) return fraction(-n, -d);
    let x = n < 0n ? -n : n;
    let y = d;
    while (y !== 0n) [x, y] = [y, x % y];
    return { n: n / x, d: d / x };
  }

  function parseDecimal(text) {
    const [mantissa, exponent = "0"] = text.split("e");
    const [whole, decimals = ""] = mantissa.split(".");
    const digits = BigInt(whole + decimals);
    const scale = BigInt(decimals.length) - BigInt(exponent);
    return scale < 0n
      ? fraction(digits * 10n ** -scale, 1n)
      : fraction(digits, 10n ** scale);
  }

  function display({ n, d }) {
    // Делим до перехода к Number, так как оба компонента могут быть больше его диапазона.
    // Оставляем минимум 17 значащих цифр для преобразования в Number.
    const length = String(n < 0n ? -n : n).length;
    const places = Math.max(0, 17 + String(d).length - length);
    const digits = n * 10n ** BigInt(places) / d;
    const number = Number(`${digits}e-${places}`);
    if (Number.isSafeInteger(number)) return number;
    const rounded = Number(number.toPrecision(15));
    return Number.isFinite(rounded) ? rounded : number;
  }

  function applyPercent(rate) {
    // Для наценки и скидки доля берётся от левого операнда.
    const amount = pending === "+" || pending === "-"
      ? fraction(left.n * rate.n, left.d * rate.d * 100n)
      : fraction(rate.n, rate.d * 100n);
    if (!pending) left = amount;
    percent = { rate, amount };
    repeat = null;
    expression = (pending ? operationLabel() + " " : "") + label(rate) + " %";
    show(amount);
  }

  function calculate(operation, b) {
    const a = left;
    if (operation === "/" && b.n === 0n) {
      reset();
      error = "На ноль делить нельзя";
      return;
    }

    switch (operation) {
      case "+": left = fraction(a.n * b.d + b.n * a.d, a.d * b.d); break;
      case "-": left = fraction(a.n * b.d - b.n * a.d, a.d * b.d); break;
      case "*": left = fraction(a.n * b.n, a.d * b.d); break;
      case "/": left = fraction(a.n * b.d, a.d * b.n); break;
    }

    show(left);
  }

  function show(number) {
    const result = display(number);
    if (!Number.isFinite(result)) {
      reset();
      error = "Число слишком большое";
      return;
    }
    value = String(result);
    entering = false;
  }

  function chooseOperation(key) {
    if (entering || percent) {
      if (pending) calculate(pending, operand());
      else left = operand();
      if (error) return;
    }
    pending = key;
    expression = operationLabel();
    entering = false;
    repeat = null;
    percent = null;
  }

  function equals() {
    if (pending) repeat = { operation: pending, right: operand() };
    if (!repeat && !percent) return;

    if (repeat) {
      const a = left;
      const { operation, right } = repeat;
      calculate(operation, right);
      if (error) return;
      if (!percent) expression = label(a) + " " + signs[operation] + " " + label(right);
    }
    expression += " =";
    pending = "";
    percent = null;
  }

  function press(key) {
    if (key === "clear") {
      reset();
    } else if (typeof key === "string" && /^[0-9.]$/.test(key)) {
      input(key);
    } else if (error) {
      return read();
    } else if (key === "%" && (entering || !pending)) {
      applyPercent(operand());
    } else if (key === "sign") {
      toggleSign();
    } else if (key === "back" && entering) {
      value = value.slice(0, -1);
      if (!value || value === "-") value = "0";
    } else if (Object.hasOwn(signs, key)) {
      chooseOperation(key);
    } else if (key === "=") {
      equals();
    }
    return read();
  }

  return { press, read, recall };
}

if (typeof window !== "undefined") window.createCalculator = createCalculator;
if (typeof module !== "undefined") module.exports = createCalculator;
