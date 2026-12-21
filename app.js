import { renderTab, timeline } from "/tabcore.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ---------- Plucked-string player (Karplus-Strong, no samples needed) ---------- */

let ctx = null;
const bufferCache = new Map();

function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  return ctx;
}

function pluckBuffer(midi) {
  if (bufferCache.has(midi)) return bufferCache.get(midi);
  const ac = audio();
  const sr = ac.sampleRate;
  const freq = 440 * Math.pow(2, (midi - 69) / 12);
  const len = Math.floor(sr * 1.8);
  const buf = ac.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  const period = Math.max(2, Math.round(sr / freq));
  const ring = new Float32Array(period);
  for (let i = 0; i < period; i++) ring[i] = Math.random() * 2 - 1;
  // soften the attack a little so it sounds like a pick, not a buzz
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < period; i++) ring[i] = 0.5 * (ring[i] + ring[i - 1]);
  const decay = 0.996 - Math.min(0.012, freq / 90000);
  let idx = 0;
  for (let i = 0; i < len; i++) {
    const next = (idx + 1) % period;
    const v = ring[idx];
    out[i] = v * 0.5;
    ring[idx] = decay * 0.5 * (v + ring[next]);
    idx = next;
  }
  const fade = Math.floor(sr * 0.05);
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
  bufferCache.set(midi, buf);
  return buf;
}

function setupPlayer(root, text, bpm, colsPerBeat) {
  const btn = $(".play-btn", root);
  const speed = $(".speed", root);
  const speedLabel = $(".speed-label", root);
  const loop = $(".loop", root);
  const bar = $(".progress span", root);
  const tabEl = $(".tab", root);
  if (!btn || !tabEl) return;

  let playing = null;

  const blocks = () => $$(".tab-block", tabEl);

  function stop() {
    if (!playing) return;
    playing.sources.forEach((s) => { try { s.stop(); } catch {} });
    cancelAnimationFrame(playing.raf);
    clearTimeout(playing.loopTimer);
    playing = null;
    btn.textContent = "▶ Play";
    btn.setAttribute("aria-pressed", "false");
    blocks().forEach((b) => b.classList.remove("playing"));
    bar.style.width = "0%";
  }

  function start() {
    const ac = audio();
    if (ac.state === "suspended") ac.resume();
    const rate = Number(speed.value) / 100;
    const tl = timeline(text, bpm * rate, colsPerBeat);
    const master = ac.createGain();
    master.gain.value = 0.6;
    master.connect(ac.destination);
    const t0 = ac.currentTime + 0.12;
    const sources = tl.events.map((ev) => {
      const src = ac.createBufferSource();
      src.buffer = pluckBuffer(ev.midi);
      src.connect(master);
      src.start(t0 + ev.t);
      return src;
    });
    playing = { sources, t0, tl, raf: 0, loopTimer: 0 };
    btn.textContent = "■ Stop";
    btn.setAttribute("aria-pressed", "true");

    const els = blocks();
    const tick = () => {
      if (!playing) return;
      const now = ac.currentTime - t0;
      bar.style.width = `${Math.min(100, (Math.max(0, now) / tl.total) * 100)}%`;
      const seg = tl.segments.find((s) => now >= s.start && now < s.start + s.dur);
      els.forEach((el, i) => el.classList.toggle("playing", !!seg && seg.block === i));
      if (seg) {
        const step = (now - seg.start) / tl.secPerStep;
        const map = seg.b.colOfStep;
        const col = map[Math.min(map.length - 1, Math.floor(step))] ?? 2;
        const el = els[seg.block];
        el.style.setProperty("--col", col);
        const cursor = $(".tab-cursor", el);
        const x = cursor.offsetLeft;
        if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = x - 40;
      }
      if (now < tl.total + 0.4) playing.raf = requestAnimationFrame(tick);
      else if (loop.checked) { stop(); start(); }
      else stop();
    };
    playing.raf = requestAnimationFrame(tick);
  }

  btn.addEventListener("click", () => (playing ? stop() : start()));
  speed.addEventListener("input", () => {
    speedLabel.textContent = `${speed.value}%`;
    if (playing) { stop(); start(); }
  });
}

/* ---------- Free tab pages ---------- */

const page = $("[data-tab-page]");
if (page) {
  const data = JSON.parse($("#tab-data").textContent);
  if (data.text) setupPlayer(page, data.text, data.bpm, data.colsPerBeat);
  else loadPremium(page, data);
}

/* ---------- Premium riffs ---------- */

async function loadPremium(root, data) {
  const locked = $(".locked", root);
  const player = $(".player", root);
  const tabEl = $(".tab", root);
  try {
    const r = await fetch(`/api/tab?slug=${encodeURIComponent(data.slug)}`, { credentials: "same-origin" });
    if (r.status === 200) {
      const { text } = await r.json();
      tabEl.innerHTML = renderTab(text);
      tabEl.hidden = false;
      locked.hidden = true;
      player.hidden = false;
      setupPlayer(root, text, data.bpm, data.colsPerBeat);
      return;
    }
  } catch {}
  locked.hidden = false;
}

/* ---------- Unlock with a Gumroad license key ---------- */

for (const form of $$("form.unlock-form")) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $(".form-msg", form);
    const button = $("button", form);
    const key = form.key.value.trim();
    if (!key) return;
    button.disabled = true;
    msg.textContent = "Checking your key…";
    msg.className = "form-msg";
    try {
      const r = await fetch("/api/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      const out = await r.json().catch(() => ({}));
      if (r.ok && out.ok) {
        msg.textContent = "Unlocked. Enjoy the riffs!";
        msg.className = "form-msg ok";
        setTimeout(() => location.reload(), 600);
        return;
      }
      msg.textContent = out.error || "That key didn't work.";
      msg.className = "form-msg err";
    } catch {
      msg.textContent = "Network problem. Try again.";
      msg.className = "form-msg err";
    }
    button.disabled = false;
  });
}

/* ---------- Show "unlocked" state on the home page ---------- */

if ($("[data-pack]")) {
  fetch("/api/session", { credentials: "same-origin" })
    .then((r) => r.json())
    .then(({ unlocked }) => {
      if (!unlocked) return;
      document.body.classList.add("unlocked");
    })
    .catch(() => {});
}

for (const btn of $$("[data-forget]")) {
  btn.addEventListener("click", async () => {
    await fetch("/api/session", { method: "DELETE" }).catch(() => {});
    location.reload();
  });
}

/* ---------- Email sign-up ---------- */

for (const form of $$("form.signup-form")) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $(".form-msg", form);
    const button = $("button", form);
    button.disabled = true;
    msg.className = "form-msg";
    msg.textContent = "Signing you up…";
    try {
      const r = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.email.value, website: form.website.value, source: form.dataset.source || "" }),
      });
      const out = await r.json().catch(() => ({}));
      if (r.ok && out.ok) {
        form.reset();
        msg.textContent = "You're in. New riffs land in your inbox first.";
        msg.className = "form-msg ok";
      } else {
        msg.textContent = out.error || "Couldn't sign you up. Try again.";
        msg.className = "form-msg err";
      }
    } catch {
      msg.textContent = "Network problem. Try again.";
      msg.className = "form-msg err";
    }
    button.disabled = false;
  });
}

/* ---------- Buy with Razorpay Checkout ---------- */

function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("checkout"));
    document.head.appendChild(s);
  });
}

for (const btn of $$(".buy-btn")) {
  const msg = btn.parentElement.querySelector(".buy-msg");
  const say = (text, cls = "") => { if (msg) { msg.textContent = text; msg.className = `form-msg buy-msg ${cls}`; } };
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    say("Opening secure checkout…");
    try {
      const r = await fetch("/api/order", { method: "POST" });
      const order = await r.json().catch(() => ({}));
      if (!r.ok || !order.ok) throw new Error(order.error || "Couldn't start the payment.");
      await loadCheckout();
      const rzp = new window.Razorpay({
        key: order.key,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: order.name,
        description: order.description,
        image: `${location.origin}/logo.png`,
        theme: { color: "#e6b85c" },
        modal: { ondismiss: () => { btn.disabled = false; say(""); } },
        handler: async (resp) => {
          say("Payment received. Unlocking…");
          const v = await fetch("/api/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(resp),
          });
          const out = await v.json().catch(() => ({}));
          if (v.ok && out.ok) {
            sessionStorage.setItem("fv_new_purchase", out.paymentId);
            location.reload();
          } else {
            btn.disabled = false;
            say(out.error || "We couldn't confirm the payment.", "err");
          }
        },
      });
      rzp.on("payment.failed", (e) => say(e.error?.description || "The payment didn't go through. You weren't charged.", "err"));
      rzp.open();
      say("");
    } catch (err) {
      btn.disabled = false;
      say(err.message === "checkout" ? "Couldn't load Razorpay. Check your connection and try again." : err.message, "err");
    }
  });
}

/* ---------- After buying: show the payment ID once, for other devices ---------- */

const newPurchase = sessionStorage.getItem("fv_new_purchase");
const banner = $(".banner");
if (newPurchase && banner) {
  sessionStorage.removeItem("fv_new_purchase");
  banner.innerHTML = "<b>Thank you! The Riff Pack is unlocked on this device.</b><br>To unlock it on your phone or another device, use your payment ID <code></code>. It's also in the email Razorpay sent you.";
  $("code", banner).textContent = newPurchase;
  banner.hidden = false;
}
