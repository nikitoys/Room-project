(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const calc = window.createCalculator();
  const keys = new Map(Array.from(document.querySelectorAll('[data-key]'), b => [b.dataset.key, b]));
  const dialog = byId('sheet');
  const sound = byId('sound');
  const history = [];
  let audio;

  // Геометрия семи сегментов в ячейке высотой 50 единиц.
  const strokes = {
    a: 'M3 1H22L18 5H7Z',
    b: 'M23 2V22L21 24L19 22V6Z',
    c: 'M23 48V28L21 26L19 28V44Z',
    d: 'M3 49H22L18 45H7Z',
    e: 'M2 48V28L4 26L6 28V44Z',
    f: 'M2 2V22L4 24L6 22V6Z',
    g: 'M5 25L7 23H18L20 25L18 27H7Z'
  };
  const mask = {
    0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg',
    5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g'
  };
  const svg = byId('digits');
  const cells = [];
  function shape(parent, tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
    parent.append(node);
    return node;
  }
  for (let i = 0; i < 12; i++) {
    const cell = shape(svg, 'g', {transform: 'translate(' + (3 + 30*i) + ' 0) skewX(-4)'});
    shape(cell, 'path', {d: Object.values(strokes).join(''), opacity: '.045'});
    const digit = shape(cell, 'path', {});
    const point = shape(cell, 'path', {d: 'M25 42h4v5l-3 3h-2l2-4h-1Z'});
    cells.push({digit, point});
  }

  function local(value) {
    return value.replace('.', ',').replaceAll('-', '−');
  }
  function fit(el) {
    el.style.transform = '';
    if (el.scrollWidth > el.clientWidth) {
      el.style.transform = 'scaleX(' + el.clientWidth / el.scrollWidth + ')';
    }
  }
  function fitText() {
    fit(byId('expression'));
    if (!byId('special').hidden) fit(byId('special'));
  }
  function render({value, expression, pending, error}) {
    const digits = value.replace('.', '');
    const fallback = error || digits.length > 12 || /e/i.test(value);
    const label = error || local(value);
    byId('number').textContent = label;
    byId('expression').textContent = expression;
    const special = byId('special');
    special.hidden = !fallback;
    special.textContent = fallback ? label : '';
    const padded = (fallback ? '' : digits).padStart(12, ' ');
    const decimalAt = value.includes('.') ? 11 - value.split('.')[1].length : -1;
    cells.forEach(({digit, point}, i) => {
      const parts = mask[padded[i]] || '';
      digit.setAttribute('d', Array.from(parts, k => strokes[k]).join(''));
      point.setAttribute('opacity', !fallback && decimalAt === i ? '1' : '0');
    });
    for (const k of ['+', '-', '*', '/']) {
      const button = keys.get(k);
      button.classList.toggle('current', pending === k);
      button.setAttribute('aria-pressed', String(pending === k));
    }
    const action = pending ? keys.get(pending).getAttribute('aria-label') : '';
    if (byId('operation').textContent !== action) byId('operation').textContent = action;
    fitText();
  }

  function clickSound() {
    if (sound.getAttribute('aria-checked') !== 'true') return;
    try {
      audio ??= new AudioContext();
      if (audio.state === 'suspended') audio.resume();
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const t = audio.currentTime;
      tone.frequency.setValueAtTime(810, t);
      tone.frequency.exponentialRampToValueAtTime(140, t + .032);
      volume.gain.setValueAtTime(.085, t);
      volume.gain.exponentialRampToValueAtTime(.0001, t + .042);
      tone.connect(volume).connect(audio.destination);
      tone.start(t);
      tone.stop(t + .044);
    } catch { sound.setAttribute('aria-checked', 'false'); }
  }
  sound.addEventListener('click', () => {
    sound.setAttribute('aria-checked', String(sound.getAttribute('aria-checked') !== 'true'));
    clickSound();
  });

  function press(key) {
    const state = calc.press(key);
    clickSound();
    render(state);
    if (key === '=' && !state.error && state.expression.endsWith('=')) {
      history.unshift({value: state.value, expression: state.expression});
      if (history.length > 40) history.pop();
    }
  }
  for (const [key, button] of keys) button.addEventListener('click', () => press(key));

  const hotkeys = {
    Enter: '=', Escape: 'clear', Delete: 'clear', Backspace: 'back', F9: 'sign',
    ',': '.', 'ю': '.', 'б': '.', '×': '*', '−': '-', '÷': '/', 'х': '*', x: '*'
  };
  // Enter активирует выбранную через Tab кнопку. После щелчка мышью он вычисляет результат.
  let tabFocus = false;
  document.addEventListener('pointerdown', () => { tabFocus = false; });
  document.addEventListener('keydown', e => {
    if (e.key === 'Tab') { tabFocus = true; return; }
    if (dialog.open || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Enter' && tabFocus && e.target.matches('button')) return;
    const key = hotkeys[e.key] ?? e.key;
    if (!keys.has(key)) return;
    tabFocus = false;
    if (e.target.matches('button')) e.target.blur();
    e.preventDefault();
    if (e.repeat && key !== 'back') return;
    const button = keys.get(key);
    button.classList.add('pushed');
    setTimeout(() => button.classList.remove('pushed'), 115);
    press(key);
  });

  function fillHistory() {
    const entries = byId('entries');
    entries.replaceChildren();
    byId('erase').hidden = !history.length;
    if (!history.length) {
      const message = document.createElement('p');
      message.textContent = 'Здесь появятся результаты после нажатия «=».';
      entries.append(message);
    }
    for (const item of history) {
      const button = document.createElement('button');
      const formula = document.createElement('span');
      const result = document.createElement('b');
      formula.textContent = item.expression;
      result.textContent = local(item.value);
      button.append(formula, result);
      button.title = 'Вернуть результат на экран';
      button.addEventListener('click', () => {
        dialog.close();
        render(calc.recall(item.value));
      });
      entries.append(button);
    }
  }
  function openSheet(showHistory) {
    byId('sheet-title').textContent = showHistory ? 'История' : 'Клавиши';
    byId('help').hidden = showHistory;
    byId('entries').hidden = !showHistory;
    byId('erase').hidden = true;
    if (showHistory) fillHistory();
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  byId('history').addEventListener('click', () => openSheet(true));
  byId('shortcuts').addEventListener('click', () => openSheet(false));
  byId('close').addEventListener('click', () => dialog.close());
  byId('erase').addEventListener('click', () => {
    history.length = 0;
    fillHistory();
    byId('close').focus();
  });
  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });
  window.addEventListener('resize', fitText);
  render(calc.read());
})();
