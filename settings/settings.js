// Settings form: every change is saved straight away.
const form = document.querySelector("main");
const field = n => form.querySelector(`[name="${n}"]`);
const status = document.getElementById("status");
let saved, saves = 0, loaded = false, changedEarly = false;

const read = el => (el.type === "checkbox" || el.type === "radio" ? el.checked : el.value);
const snapshot = () => new Map([...form.querySelectorAll("[name]")].map(el => [el, read(el)]));

// `since` is the form when this answer was asked for: a field that differs now holds
// newer input than the answer, so it's left alone
function fill(s, since) {
  const fresh = el => read(el) === since.get(el);
  for (const el of form.querySelectorAll("[name]")) {
    if (!fresh(el) || (document.activeElement === el && el.type === "text")) continue;
    const v = s[el.name];
    if (el.type === "checkbox") el.checked = !!v;
    else if (el.type !== "radio" && v !== undefined && v !== null) el.value = v;
  }
  const fixed = /^#[0-9a-f]{6}$/i.test(s.accent);
  if (fresh(field("accentColor"))) field("accentColor").value = fixed ? s.accent : "#bf8cff";
  const mode = form.querySelector(`[name="accentMode"][value="${fixed ? "fixed" : "album"}"]`);
  if (fresh(mode)) mode.checked = true;
}

function collect() {
  const out = {};
  for (const el of form.querySelectorAll("[name]")) {
    if (el.type === "radio" || el.name === "accentColor") continue;
    out[el.name] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value.trim();
  }
  out.accent = form.querySelector('[name="accentMode"]:checked').value === "fixed" ? field("accentColor").value : "album";
  return out;
}

async function save() {
  const mine = ++saves, since = snapshot();
  try {
    saved = await window.settings.save(collect());
    if (mine === saves) fill(saved, since); // a newer save's answer is still to come
    status.textContent = "Saved.";
  } catch (e) {
    status.textContent = `Couldn't save: ${e.message}`;
  }
  clearTimeout(form._t);
  form._t = setTimeout(() => (status.textContent = ""), 2000);
}
// before the settings have loaded the form is mostly empty: saving it would wipe them
form.addEventListener("change", () => { if (loaded) save(); else changedEarly = true; });
let inputDirty = false;
form.addEventListener("input", () => { inputDirty = true; if (loaded) save(); else changedEarly = true; });
window.addEventListener?.("beforeunload", e => {
  if (!loaded || !inputDirty) return;
  const result = window.settings.saveSync(collect());
  if (!result.ok) { e.preventDefault(); e.returnValue = false; status.textContent = "Couldn't save: " + result.error; }
});
// picking a colour means using it
field("accentColor").addEventListener("input", () => { form.querySelector('[name="accentMode"][value="fixed"]').checked = true; });

// custom pet: shown by name, picked or cleared through the main process
function drawPet(s) {
  document.getElementById("petName").textContent = s.petName || "the cat";
  document.getElementById("petClear").hidden = !s.petName;
  document.getElementById("petDoudou").hidden = s.customPet === "doudou";
}
for (const [id, call] of [["petDoudou", "useDoudou"], ["petPick", "pickPet"], ["petClear", "clearPet"]]) {
  document.getElementById(id).addEventListener("click", async () => {
    try { saved = await window.settings[call](); fill(saved, snapshot()); drawPet(saved); status.textContent = saved.petName ? `Pet: ${saved.petName}` : "Back to the cat."; }
    catch (e) { status.textContent = `Couldn't use that pet: ${e.message.replace(/^.*Error: /, "")}`; }
  });
}

// Theme Studio: share the current look as a code, or apply someone else's
document.getElementById("themeCopy").addEventListener("click", async () => {
  const code = await window.settings.themeCode();
  try { await navigator.clipboard.writeText(code); status.textContent = "Theme code copied."; }
  catch { document.getElementById("themeCode").value = code; status.textContent = "Copy the code from the box."; }
});
document.getElementById("themeApply").addEventListener("click", async () => {
  const box = document.getElementById("themeCode");
  try {
    saved = await window.settings.themeApply(box.value);
    fill(saved, snapshot());
    box.value = "";
    status.textContent = "Theme applied.";
  } catch { status.textContent = "That isn't an Islet theme code."; }
});

function calendarStatus(ev) {
  document.getElementById("calendarStatus").textContent = ev?.error || (ev ? "Next: " + ev.title + " at " + new Date(ev.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "No upcoming event (or calendar off).");
}
window.settings.onCalendarStatus?.(calendarStatus);
const atStart = snapshot();
window.settings.load().then(s => {
  calendarStatus(s.calendarState);
  saved = s; fill(s, atStart); drawPet(s); loaded = true;
  if (changedEarly) save();
});
