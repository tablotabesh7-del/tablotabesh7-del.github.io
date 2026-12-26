import { ALGO, VERSION, verifyClaim, verifyObject } from "./eci-verifier.js";

const BADGES = {
  verified_true: "ok",
  verified_false: "bad",
  invalid_claim: "warn",
  sensitive_refused: "mute",
};

const fa = (value) => String(value).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);

const tbody = document.getElementById("test-rows");
const statsPass = document.getElementById("stat-pass");
const statsFail = document.getElementById("stat-fail");
const statsEngine = document.getElementById("stat-engine");
const engineBadge = document.getElementById("engine-badge");
const suiteStatus = document.getElementById("suite-status");
const searchInput = document.getElementById("search");
const verdictFilter = document.getElementById("verdict-filter");
const filterCount = document.getElementById("filter-count");
const rerunButton = document.getElementById("rerun");

let rows = [];

function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.dir) node.dir = options.dir;
  if (options.title) node.title = options.title;
  if (options.style) node.style.cssText = options.style;
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child);
  }
  return node;
}

function sameResult(actual, expected) {
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  if (actualKeys.length !== expectedKeys.length) return false;
  for (let i = 0; i < actualKeys.length; i += 1) {
    if (actualKeys[i] !== expectedKeys[i]) return false;
    const key = actualKeys[i];
    if (!Object.is(actual[key], expected[key])) return false;
  }
  return true;
}

function inputText(input) {
  if (typeof input === "string") return input === "" ? '""' : input;
  return JSON.stringify(input);
}

function renderStats(total, passed, failed) {
  statsPass.textContent = fa(passed);
  statsFail.textContent = fa(failed);
  statsEngine.textContent = `v${VERSION}`;
  const counts = { verified_true: 0, verified_false: 0, invalid_claim: 0, sensitive_refused: 0 };
  for (const row of rows) counts[row.case.expected.verdict] = (counts[row.case.expected.verdict] || 0) + 1;
  engineBadge.textContent = `نسخهٔ ${VERSION} · ${ALGO}`;
  engineBadge.className = `badge ${failed === 0 ? "ok" : "bad"}`;
  if (failed === 0) {
    suiteStatus.textContent = `همهٔ ${fa(total)} بردار قبول شد. درست: ${fa(counts.verified_true)} · غلط: ${fa(counts.verified_false)} · نامعتبر: ${fa(counts.invalid_claim)} · حساس: ${fa(counts.sensitive_refused)} · موتور ${ALGO}`;
    suiteStatus.style.color = "#a7f3d0";
  } else {
    suiteStatus.textContent = `${fa(passed)} از ${fa(total)} بردار قبول شد و ${fa(failed)} بردار ناموفق بود. جزئیات ردیف‌های قرمز را ببین.`;
    suiteStatus.style.color = "#fecdd3";
  }
}

function renderRows() {
  const query = searchInput.value.trim().toLowerCase();
  const verdict = verdictFilter.value;
  const visible = rows.filter((row) => {
    if (verdict && row.case.expected.verdict !== verdict) return false;
    if (!query) return true;
    const haystack = [
      row.case.id,
      inputText(row.case.input),
      row.case.expected.verdict,
      row.case.expected.reason || "",
      row.case.expected.receipt,
      row.actual.verdict,
      row.actual.reason || "",
    ].join(" ").toLowerCase();
    return haystack.includes(query);
  });

  tbody.replaceChildren();
  if (visible.length === 0) {
    const tr = el("tr");
    tr.append(el("td", { className: "muted", text: "موردی با این فیلتر پیدا نشد." }));
    tr.firstChild.colSpan = 6;
    tbody.append(tr);
  }
  for (const row of visible) {
    const expected = row.case.expected;
    const tr = el("tr", { className: row.pass ? "" : "row-fail" });

    const statusTd = el("td");
    statusTd.append(el("span", {
      className: `test-status ${row.pass ? "pass" : "fail"}`,
      text: row.pass ? "قبول" : "ناموفق",
      title: row.pass ? "همهٔ فیلدها با خروجی مورد انتظار یکسان است" : `فعلی: ${row.actual.verdict} · ${row.actual.receipt}`,
    }));
    tr.append(statusTd);

    const idTd = el("td", { className: "case-id" });
    idTd.append(el("code", { text: row.case.id }));
    tr.append(idTd);

    const inputTd = el("td", { className: "case-input" });
    inputTd.append(document.createTextNode(inputText(row.case.input)));
    if (!row.pass) {
      inputTd.append(el("div", {
        className: "small",
        style: "color:#fecdd3",
        text: `فعلی: ${row.actual.verdict} · ${row.actual.reason ?? "بدون دلیل"} · ${row.actual.receipt}`,
      }));
    }
    tr.append(inputTd);

    const verdictTd = el("td");
    verdictTd.append(el("span", {
      className: `badge ${BADGES[expected.verdict] || "mute"}`,
      text: expected.verdict,
    }));
    tr.append(verdictTd);

    const reasonTd = el("td");
    if (expected.reason) reasonTd.append(el("code", { text: expected.reason }));
    else reasonTd.append(el("span", { className: "dim small", text: "ندارد" }));
    tr.append(reasonTd);

    const receiptTd = el("td", { className: "ltr" });
    receiptTd.append(el("code", {
      text: `${expected.receipt.slice(0, 16)}…`,
      title: expected.receipt,
    }));
    tr.append(receiptTd);

    tbody.append(tr);
  }
  filterCount.textContent = `نمایش ${fa(visible.length)} از ${fa(rows.length)} بردار`;
}

async function runSuite() {
  rerunButton.disabled = true;
  suiteStatus.style.color = "";
  suiteStatus.textContent = "در حال خواندن conformance.json و اجرای بردارها…";
  try {
    const response = await fetch("conformance.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const fixture = await response.json();
    if (!fixture || !Array.isArray(fixture.cases)) throw new Error("ساختار conformance.json معتبر نیست");
    rows = fixture.cases.map((item) => {
      const actual = typeof item.input === "string" ? verifyClaim(item.input) : verifyObject(item.input);
      return { case: item, actual, pass: sameResult(actual, item.expected) };
    });
    const passed = rows.filter((row) => row.pass).length;
    const failed = rows.length - passed;
    renderStats(rows.length, passed, failed);
    if (fixture.algo !== ALGO || (fixture.engine_version && fixture.engine_version !== VERSION)) {
      suiteStatus.textContent += ` هشدار: الگوریتم یا نسخهٔ فایل (${fixture.engine_version || "نامشخص"}/${fixture.algo}) با موتور صفحه (${VERSION}/${ALGO}) یکی نیست.`;
      suiteStatus.style.color = "#fde68a";
    }
    renderRows();
  } catch (error) {
    suiteStatus.textContent = `بارگذاری یا اجرای تست‌ها ممکن نشد: ${error.message}. صفحه را از طریق نشانی عمومی (https) باز کن؛ اجرای محلی با fetch همین‌مسیر هم کار می‌کند.`;
    suiteStatus.style.color = "#fecdd3";
    engineBadge.textContent = "خطا در بارگذاری";
    engineBadge.className = "badge bad";
    tbody.replaceChildren();
    const tr = el("tr");
    const td = el("td", { className: "muted", text: "بردارها بارگذاری نشدند." });
    td.colSpan = 6;
    tr.append(td);
    tbody.append(tr);
    filterCount.textContent = "";
    console.error(error);
  } finally {
    rerunButton.disabled = false;
  }
}

searchInput.addEventListener("input", renderRows);
verdictFilter.addEventListener("change", renderRows);
rerunButton.addEventListener("click", runSuite);
runSuite();
