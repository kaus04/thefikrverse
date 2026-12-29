// Shared by the build (Node) and the browser: turns a plain-text tab into HTML and a
// list of timed notes for the player. Tab format: six lines e B G D A E, "|" bar lines,
// optional chord line above, "#" comment lines, "(x2)" after a block repeats it.

const STRING_MIDI = { e: 64, B: 59, G: 55, D: 50, A: 45, E: 40 };
const STRING_RE = /^([eBGDAE])\|/;

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Split a tab file into comment notes and 6-string blocks. */
export function parseTab(text) {
  const lines = String(text).replace(/\r/g, "").split("\n");
  const items = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (STRING_RE.test(line)) {
      const strings = [];
      while (i < lines.length && STRING_RE.test(lines[i])) strings.push(lines[i++]);
      const prev = items[items.length - 1];
      const chord = prev && prev.type === "chord" ? items.pop().text : "";
      items.push(makeBlock(strings, chord));
      continue;
    }
    if (/^\s*#/.test(line)) items.push({ type: "note", text: line.replace(/^\s*#\s?/, "") });
    else if (line.trim()) items.push({ type: "chord", text: line });
    i++;
  }
  return items.map((it) => (it.type === "chord" ? { type: "note", text: it.text.trim() } : it));
}

function makeBlock(strings, chord) {
  const repeatMatch = strings.join(" ").match(/\(x(\d+)\)/i);
  const repeat = repeatMatch ? Math.min(8, Number(repeatMatch[1])) : 1;
  // Columns that hold music: from just after "e|" up to the last "|" on the line.
  const ref = strings[0];
  const end = ref.lastIndexOf("|");
  const stepOfCol = [];
  const colOfStep = [];
  let step = 0;
  for (let c = 2; c < end; c++) {
    stepOfCol[c] = step;
    if (ref[c] !== "|") colOfStep[step++] = c;
  }
  const notes = [];
  for (const s of strings) {
    const name = s[0];
    const base = STRING_MIDI[name];
    for (let c = 2; c < end; c++) {
      if (/\d/.test(s[c]) && !/\d/.test(s[c - 1])) {
        let j = c;
        while (j < end && /\d/.test(s[j]) && j - c < 2) j++;
        const fret = Number(s.slice(c, j));
        if (fret <= 24) notes.push({ step: stepOfCol[c], col: c, string: name, fret, midi: base + fret });
      }
    }
  }
  notes.sort((a, b) => a.step - b.step);
  return { type: "block", chord, strings, steps: step, repeat, notes, stepOfCol, colOfStep };
}

/** HTML for the tab. Each block gets data so the player can move a cursor across it. */
export function renderTab(text) {
  const items = parseTab(text);
  let blockIndex = 0;
  return items
    .map((it) => {
      if (it.type === "note") return `<p class="tab-note">${escapeHtml(it.text)}</p>`;
      const body = [it.chord ? `<span class="tab-chord">${escapeHtml(it.chord)}</span>` : null, ...it.strings.map(colorize)]
        .filter((x) => x !== null)
        .join("\n");
      return `<div class="tab-block" data-block="${blockIndex++}"><pre>${body}</pre><span class="tab-cursor" aria-hidden="true"></span></div>`;
    })
    .join("\n");
}

function colorize(line) {
  return escapeHtml(line)
    .replace(/(\d+)/g, '<b>$1</b>')
    .replace(/([hp\/\\~b])(?=<b>|-|\||$)/g, '<i>$1</i>')
    .replace(/(<\/b>)([r.])(?=-|\||$)/g, '$1<i>$2</i>');
}

/** Timeline for the player: [{t, midi, block, col}] in seconds at the given tempo. */
export function timeline(text, bpm, colsPerBeat) {
  const secPerStep = 60 / bpm / colsPerBeat;
  const blocks = parseTab(text).filter((it) => it.type === "block");
  const events = [];
  const segments = [];
  let t = 0;
  blocks.forEach((b, bi) => {
    for (let r = 0; r < b.repeat; r++) {
      segments.push({ block: bi, start: t, dur: b.steps * secPerStep, b });
      for (const n of b.notes) events.push({ t: t + n.step * secPerStep, midi: n.midi, block: bi, col: n.col });
      t += b.steps * secPerStep;
    }
  });
  return { events, segments, total: t, secPerStep };
}
