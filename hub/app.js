import { VERSION, verifyObject } from "./eci-verifier.js";

const HISTORY_KEY = "eci_hub_history_v3";
const HISTORY_LIMIT = 12;
const STORED_CLAIM_LIMIT = 400;

const VERDICT_META = {
  verified_true: { badge: "ok", short: "درست", title: "درست است: دو طرف دقیقاً برابرند." },
  verified_false: { badge: "bad", short: "غلط", title: "غلط است: دو طرف برابر نیستند." },
  invalid_claim: { badge: "warn", short: "نامعتبر", title: "ادعای نامعتبر" },
  sensitive_refused: { badge: "mute", short: "حساس، رد شد", title: "ورودی حساس رد شد" },
};

const REASON_FA = {
  empty: "ورودی خالی است.",
  too_long: "ورودی از ۲۰۰ نویسه بلندتر است.",
  missing_equals: "علامت = ندارد. معادلهٔ کامل بنویس یا سمت راست را در کادر اختیاری بگذار.",
  multiple_equals: "بیش از یک علامت = دارد.",
  invalid_number: "عدد اعشاری ناقص یا نامعتبر است.",
  unexpected_character: "نویسهٔ غیرمجاز دارد. فقط عدد، + - * / ( ) و = پذیرفته است.",
  syntax_error: "ساختار عبارت نادرست است.",
  division_by_zero: "تقسیم بر صفر تعریف نشده است.",
  overflow: "نتیجه یا عدد از حد مجاز ۱۰ به توان ۱۵ فراتر رفت.",
};

const CAUSE_FA = {
  credential: "متن شبیه رمز، گذرواژه یا کلید امنیتی است.",
  personal_email: "نشانی ایمیل شخصی است.",
  long_digit_sequence_card_or_account: "دنبالهٔ ۱۶ رقمی یا بیشتر، مانند شمارهٔ کارت یا حساب، دارد.",
};

const form = document.getElementById("verify-form");
const claimInput = document.getElementById("claim");
const expectedInput = document.getElementById("expected");
const resultCard = document.getElementById("result-card");
const feedback = document.getElementById("feedback");
const historyList = document.getElementById("history-list");
const historyEmpty = document.getElementById("history-empty");
const clearHistoryBtn = document.getElementById("clear-history");
const categoryGrid = document.getElementById("category-grid");
const benchmarkMeta = document.getElementById("benchmark-meta");

const faDigits = (value) => String(value).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);

let historyItems = loadHistory();

function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.dir) node.dir = options.dir;
  if (options.type) node.type = options.type;
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) node.setAttribute(key, value);
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child);
  }
  return node;
}

function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === "object" && VERDICT_META[item.verdict] && typeof item.receipt === "string")
      .slice(0, HISTORY_LIMIT);
  } catch {
    return [];
  }
}

function saveHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Private mode or blocked storage: history stays in memory for this visit.
  }
}

function setFeedback(message, ok = true) {
  feedback.textContent = message;
  feedback.style.color = ok ? "#a5f3fc" : "#fecdd3";
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy selection path.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function buildShareUrl(claim, expected) {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("claim", claim);
  if (expected.trim() !== "") url.searchParams.set("expected", expected);
  return url.toString();
}

function stripShareParams() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("claim") && !url.searchParams.has("expected")) return;
  url.searchParams.delete("claim");
  url.searchParams.delete("expected");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

function syncUrl(claim, expected, result) {
  const normalizedLength = [...claim.trim()].length;
  if (result.verdict === "sensitive_refused" || claim === "" || normalizedLength > 200) {
    stripShareParams();
    return;
  }
  const url = buildShareUrl(claim, expected);
  history.replaceState(null, "", url.toString());
}

function kvRow(label, value, ltr = false) {
  const dd = el("dd");
  if (ltr) {
    dd.append(el("code", { text: String(value), dir: "ltr" }));
  } else {
    dd.textContent = String(value);
  }
  return [el("dt", { text: label }), dd];
}

function hashRow(label, value, copyLabel, onCopy) {
  const code = el("code", { text: value, dir: "ltr" });
  const button = el("button", {
    className: "btn btn-ghost btn-small",
    type: "button",
    text: copyLabel,
  });
  button.addEventListener("click", async () => {
    const ok = await copyText(value);
    setFeedback(ok ? `${label} در کلیپ‌بورد کپی شد.` : `کپی خودکار ممکن نشد؛ ${label} را دستی انتخاب و کپی کن.`, ok);
  });
  return [el("dt", { text: label }), el("dd", {}, el("div", { className: "hash-row" }, code, button))];
}

function downloadJson(result) {
  const blob = new Blob([JSON.stringify(result, null, 2) + "\n"], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `eci-receipt-${result.receipt.slice(0, 12)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  setFeedback("فایل JSON رسید دانلود شد.");
}

function renderResult(result, rawClaim, rawExpected) {
  const meta = VERDICT_META[result.verdict] || VERDICT_META.invalid_claim;
  const fragment = document.createDocumentFragment();

  const head = el("div", { className: "result-head" });
  head.append(
    el("span", { className: `badge ${meta.badge}`, text: result.verdict }),
    el("h3", { className: "result-title", text: meta.title }),
  );
  fragment.append(head);
  fragment.append(el("p", { className: "result-sub", text: `موتور ${result.algo} · نسخهٔ ${VERSION} · دادهٔ مصنوعی فقط` }));

  if (result.verdict === "verified_true" || result.verdict === "verified_false") {
    const kv = el("dl", { className: "kv" });
    kv.append(...kvRow("ادعای نرمال‌شده", result.canonical_claim, true));
    kv.append(...kvRow("مقدار سمت چپ", result.left, true));
    kv.append(...kvRow("مقدار سمت راست", result.right, true));
    kv.append(...kvRow("اختلاف (چپ منهای راست)", result.difference, true));
    fragment.append(kv);
    fragment.append(el("p", {
      className: "small muted",
      text: result.verdict === "verified_true"
        ? "هر دو طرف با کسر دقیق محاسبه شدند و مقدار یکسان دارند."
        : "هر دو طرف با کسر دقیق محاسبه شدند و مقدار یکسان ندارند. رسید این نتیجهٔ منفی را هم ثبت می‌کند.",
    }));
  } else if (result.verdict === "invalid_claim") {
    const kv = el("dl", { className: "kv" });
    const reasonFa = REASON_FA[result.reason] || "ورودی از قالب معادلهٔ حسابی پیروی نمی‌کند.";
    kv.append(...kvRow("دلیل", `${reasonFa} (${result.reason})`));
    if (rawClaim.trim() !== "" && rawClaim.length <= 200) {
      kv.append(...kvRow("ورودی بررسی‌شده", rawClaim, true));
    }
    kv.append(...hashRow("هش ادعا", result.claim_hash, "کپی هش"));
    fragment.append(kv);
  } else {
    const causeFa = CAUSE_FA[result.reason] || "الگوی حساس تشخیص داده شد.";
    const kv = el("dl", { className: "kv" });
    kv.append(...kvRow("علت رد", `${causeFa} (${result.reason})`));
    kv.append(...kvRow("رفتار", "ورودی در پاسخ، تاریخچه یا لینک اشتراک بازتاب داده نشد."));
    fragment.append(kv);
  }

  const kvHash = el("dl", { className: "kv" });
  kvHash.append(...hashRow("رسید SHA-256", result.receipt, "کپی"));
  if (result.verdict !== "sensitive_refused") {
    kvHash.append(...hashRow("هش ادعا", result.claim_hash, "کپی"));
  }
  fragment.append(kvHash);

  const actions = el("div", { className: "result-actions" });
  const copyReceipt = el("button", { className: "btn btn-primary btn-small", type: "button", text: "کپی رسید" });
  copyReceipt.addEventListener("click", async () => {
    const ok = await copyText(result.receipt);
    setFeedback(ok ? "رسید در کلیپ‌بورد کپی شد." : "کپی خودکار ممکن نشد؛ رسید را دستی انتخاب و کپی کن.", ok);
  });
  actions.append(copyReceipt);

  if (result.verdict !== "sensitive_refused" && rawClaim.trim() !== "" && [...rawClaim.trim()].length <= 200) {
    const shareUrl = buildShareUrl(rawClaim, rawExpected);
    const copyLink = el("button", { className: "btn btn-ghost btn-small", type: "button", text: "کپی لینک اشتراک" });
    copyLink.addEventListener("click", async () => {
      const ok = await copyText(shareUrl);
      setFeedback(ok ? "لینک اشتراک کپی شد." : "کپی خودکار ممکن نشد؛ نشانی صفحه را از نوار مرورگر کپی کن.", ok);
    });
    actions.append(copyLink);
  }

  const download = el("button", { className: "btn btn-ghost btn-small", type: "button", text: "دانلود JSON" });
  download.addEventListener("click", () => downloadJson(result));
  actions.append(download);
  fragment.append(actions);

  resultCard.dataset.verdict = result.verdict;
  resultCard.replaceChildren(fragment);
}

function persistResult(result, rawClaim, rawExpected) {
  const sensitive = result.verdict === "sensitive_refused";
  const limited = (text) => {
    const clean = sensitive ? "" : String(text);
    return clean.length > STORED_CLAIM_LIMIT ? clean.slice(0, STORED_CLAIM_LIMIT) + "…" : clean;
  };
  const entry = {
    verdict: result.verdict,
    claim: limited(rawClaim),
    expected: limited(rawExpected),
    reason: result.reason,
    receipt: result.receipt,
    at: Date.now(),
  };
  historyItems = [
    entry,
    ...historyItems.filter((item) => !(
      item.verdict === entry.verdict
      && item.claim === entry.claim
      && item.expected === entry.expected
      && item.reason === entry.reason
    )),
  ].slice(0, HISTORY_LIMIT);
  saveHistory(historyItems);
  renderHistory();
}

function renderHistory() {
  historyList.replaceChildren();
  historyEmpty.hidden = historyItems.length > 0;
  for (const item of historyItems) {
    const meta = VERDICT_META[item.verdict];
    const isSensitive = item.verdict === "sensitive_refused";
    const info = el("div");
    const claimNode = el("span", {
      className: `history-claim${isSensitive ? " is-text" : ""}`,
      text: isSensitive ? "ورودی حساس رد شد" : (item.claim || "(خالی)"),
    });
    const when = new Date(item.at);
    const timeLabel = Number.isNaN(when.getTime()) ? "" : when.toLocaleString("fa-IR");
    info.append(
      claimNode,
      el("span", { className: "history-meta", text: `${meta.short} · ${timeLabel} · رسید ${item.receipt.slice(0, 12)}…` }),
    );
    const li = el("li", { className: "history-item" }, el("span", { className: `badge ${meta.badge}`, text: meta.short }), info);
    if (!isSensitive) {
      const restore = el("button", { className: "btn btn-ghost btn-small", type: "button", text: "بازیابی" });
      restore.addEventListener("click", () => {
        claimInput.value = item.claim || "";
        expectedInput.value = item.expected || "";
        runVerification({ updateUrl: true, persist: false });
        claimInput.focus();
      });
      li.append(restore);
    }
    historyList.append(li);
  }
}

function runVerification({ updateUrl = true, persist = true } = {}) {
  const claim = claimInput.value;
  const expected = expectedInput.value;
  const result = verifyObject({ claim, expected });
  renderResult(result, claim, expected);
  if (updateUrl) syncUrl(claim, expected, result);
  if (persist) persistResult(result, claim, expected);
  return result;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  setFeedback("");
  runVerification();
});

claimInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

expectedInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

document.querySelectorAll(".example-btn").forEach((button) => {
  button.addEventListener("click", () => {
    claimInput.value = button.dataset.claim || "";
    expectedInput.value = button.dataset.expected || "";
    setFeedback("");
    runVerification();
  });
});

document.getElementById("clear-btn").addEventListener("click", () => {
  claimInput.value = "";
  expectedInput.value = "";
  resultCard.dataset.verdict = "";
  resultCard.replaceChildren(
    el("div", { className: "result-empty" }, el("strong", { text: "چیزی برای نمایش نیست." }), "یک معادله بنویس یا یکی از نمونه‌ها را انتخاب کن."),
  );
  stripShareParams();
  setFeedback("");
  claimInput.focus();
});

clearHistoryBtn.addEventListener("click", () => {
  historyItems = [];
  saveHistory(historyItems);
  renderHistory();
  setFeedback("تاریخچهٔ محلی پاک شد.");
});

async function loadBenchmark() {
  try {
    const response = await fetch("benchmark.json", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    if (data.name !== "eci-verify-benchmark-v3" || !Array.isArray(data.by_category)) return;
    const grid = document.createDocumentFragment();
    for (const row of data.by_category) {
      const card = el("div", { className: "cat-card" });
      card.append(
        el("code", { text: row.category, dir: "ltr" }),
        el("span", { className: "cat-score", text: `${faDigits(row.verify_claim_correct)}/${faDigits(row.n)}` }),
      );
      card.title = `true: ${row.true_claims} · integer_sum_v2: ${row.integer_sum_v2_correct}`;
      grid.append(card);
    }
    categoryGrid.replaceChildren(grid);
    const passed = (data.robustness || []).filter((r) => r.passed).length;
    const total = (data.robustness || []).length;
    benchmarkMeta.replaceChildren(
      document.createTextNode(
        `${faDigits(data.categories.length)} دسته، ${faDigits(data.n_tasks)} ادعا، ${faDigits(passed)}/${faDigits(total)} آزمون مقاومت. هش بستهٔ داده: `,
      ),
      el("code", { text: data.packet_hash, dir: "ltr" }),
      document.createTextNode("."),
    );
  } catch {
    // Static benchmark table and category cards remain as fallback.
  }
}

function init() {
  renderHistory();
  loadBenchmark();
  const params = new URLSearchParams(window.location.search);
  const sharedClaim = params.get("claim");
  const sharedExpected = params.get("expected");
  if (sharedClaim !== null) {
    claimInput.value = sharedClaim;
    if (sharedExpected !== null) expectedInput.value = sharedExpected;
    if (sharedClaim !== "") runVerification({ updateUrl: true, persist: true });
  }
}

init();
