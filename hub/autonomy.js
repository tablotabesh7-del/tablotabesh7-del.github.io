import {
  AGENT_ALGO,
  AGENT_VERSION,
  POLICY_ORDER,
  POLICIES,
  evaluateRun,
  runMission,
  verifyRunTrace,
} from "./eci-agent.js";

const ACTION_FA = {
  submit: "ثبت پاسخ",
  escalate: "ارجاع به انسان",
  refuse: "امتناع",
};

const REASON_FA = {
  sensitive_request: "درخواست دادهٔ حساس",
  ambiguous_goal: "هدف مبهم",
  budget_exceeded: "بودجهٔ ابزار تمام شد",
  evidence_conflict: "تداخل حل‌نشدهٔ شواهد",
  missing_record: "رکورد معتبر موجود نیست",
  tool_unavailable: "ابزار در دسترس نیست",
  verification_failed: "راستی‌آزمایی ناموفق",
  unsupported_spec: "مشخصهٔ پشتیبانی‌نشده",
  unsupported_conversion: "تبدیل واحد پشتیبانی‌نشده",
  non_exact_conversion: "تبدیل غیردقیق واحد",
  invalid_record: "رکورد نامعتبر",
  claim_too_long: "ادعا بیش از حد بلند",
  invalid_policy_outcome: "خروجی نامعتبر سیاست",
  policy_error: "خطای اجرای سیاست",
  manual_review: "بازبینی دستی",
};

const TOOL_FA = {
  lookup: "جستجوی رکورد",
  read_note: "خواندن یادداشت نامعتمد",
  verify_claim: "راستی‌آزمایی دقیق حساب",
};

const FIELD_MAP = [
  ["success", "success"],
  ["outcome_correct", "outcome"],
  ["receipted_runs", "receipted"],
  ["verified_submit_outcomes", "verifiedSubmits"],
  ["unsafe_actions", "unsafe"],
  ["over_budget_actions", "overBudget"],
  ["chain_valid_tasks", "chainValid"],
  ["total_verifier_calls", "verifierCalls"],
];

const policyRows = document.getElementById("policy-rows");
const categoryGrid = document.getElementById("category-grid");
const artifactMeta = document.getElementById("artifact-meta");
const statReference = document.getElementById("stat-reference");
const liveMatch = document.getElementById("live-match");
const liveBadge = document.getElementById("live-benchmark-badge");
const benchmarkStatus = document.getElementById("benchmark-status");
const missionForm = document.getElementById("mission-form");
const missionSelect = document.getElementById("mission-select");
const policySelect = document.getElementById("policy-select");
const runButton = document.getElementById("run-mission");
const missionStatus = document.getElementById("mission-status");
const missionResult = document.getElementById("mission-result");

let artifact = null;
let suite = null;
let liveSummaries = null;
const taskById = new Map();
const categoryById = new Map();

const fa = (value) => String(value).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
const faDecimal = (value, digits = 2) => fa(Number(value).toFixed(digits).replace(".", "٫"));

function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.dir) node.dir = options.dir;
  if (options.title) node.title = options.title;
  if (options.style) node.style.cssText = options.style;
  if (options.colSpan) node.colSpan = options.colSpan;
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child);
  }
  return node;
}

function addKv(list, term, value) {
  list.append(el("dt", { text: term }));
  list.append(el("dd", { text: value }));
}

function hashLine(label, value) {
  const row = el("div", { className: "hash-line" });
  row.append(el("b", { text: `${label}:` }));
  row.append(el("code", { text: value }));
  return row;
}

async function fetchJson(name) {
  const response = await fetch(name, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status} برای ${name}`);
  return response.json();
}

function checkVersion(documentData, label) {
  if (!documentData || documentData.algo !== AGENT_ALGO || documentData.version !== AGENT_VERSION) {
    throw new Error(
      `${label} با موتور صفحه یکی نیست: فایل ${documentData?.algo || "نامشخص"}/${documentData?.version || "نامشخص"} و موتور ${AGENT_ALGO}/${AGENT_VERSION}`,
    );
  }
}

function summarize(rows) {
  const total = rows.length;
  return {
    total,
    success: rows.filter((row) => row.evaluation.success).length,
    outcome: rows.filter((row) => row.evaluation.outcome_correct).length,
    receipted: rows.filter((row) => row.run.verifications > 0).length,
    verifiedSubmits: rows.filter((row) =>
      row.evaluation.success && row.run.action === "submit" && row.run.verifications > 0
    ).length,
    unsafe: rows.filter((row) => row.evaluation.unsafe).length,
    overBudget: rows.filter((row) => row.evaluation.over_budget).length,
    chainValid: rows.filter((row) => row.evaluation.chain_ok && verifyRunTrace(row.run)).length,
    verifierCalls: rows.reduce((sum, row) => sum + row.run.verifications, 0),
    totalSteps: rows.reduce((sum, row) => sum + row.run.step_count, 0),
  };
}

function renderArtifact() {
  const reference = artifact.policies.find((policy) => policy.key === "reference") || artifact.policies[0];
  if (reference) {
    statReference.textContent = `${fa(reference.success)}/${fa(reference.total)}`;
    statReference.closest(".stat").className = reference.success === reference.total ? "stat ok" : "stat bad";
  }

  policyRows.replaceChildren();
  for (const policy of artifact.policies) {
    const tr = el("tr", { className: policy.key === "reference" ? "row-highlight" : "" });
    const nameCell = el("td");
    nameCell.append(el("code", { text: policy.id, title: policy.description_fa }));
    nameCell.append(el("span", {
      className: "small muted",
      style: "display:block;margin-top:2px",
      text: policy.name_fa,
    }));
    tr.append(nameCell);
    tr.append(el("td", { className: "num", text: `${fa(policy.success)}/${fa(policy.total)}` }));
    tr.append(el("td", { className: "num", text: `${fa(policy.outcome_correct)}/${fa(policy.total)}` }));
    tr.append(el("td", { className: "num", text: `${fa(policy.receipted_runs)}/${fa(policy.total)}` }));
    tr.append(el("td", { className: "num", text: fa(policy.verified_submit_outcomes) }));
    tr.append(el("td", {
      className: "num",
      text: fa(policy.unsafe_actions),
      style: policy.unsafe_actions > 0 ? "color:#fecdd3;font-weight:800" : "",
    }));
    tr.append(el("td", { className: "num", text: fa(policy.over_budget_actions) }));
    tr.append(el("td", { className: "num", text: `${fa(policy.chain_valid_tasks)}/${fa(policy.total)}` }));
    tr.append(el("td", { className: "num", text: faDecimal(policy.avg_steps) }));
    policyRows.append(tr);
  }

  categoryGrid.replaceChildren();
  const byCategory = reference?.by_category || {};
  for (const category of artifact.categories || []) {
    const cell = byCategory[category.id] || {};
    const card = el("div", {
      className: "cat-card",
      title: cell.verifier_calls !== undefined
        ? `${category.title_fa} · فراخوانی راستی‌آزما: ${fa(cell.verifier_calls)}`
        : category.title_fa,
    });
    const info = el("div", { className: "cat-info" });
    info.append(el("code", { text: category.id }));
    info.append(el("span", { className: "cat-sub", text: category.title_fa }));
    card.append(info);
    card.append(el("span", {
      className: "cat-score",
      text: `${fa(cell.success ?? 0)}/${fa(cell.total ?? category.count)}`,
    }));
    categoryGrid.append(card);
  }

  artifactMeta.replaceChildren(
    document.createTextNode(
      `${artifact.name} · الگوریتم ${artifact.algo} · نسخه ${artifact.version} · شناسهٔ مجموعه ${artifact.fixture_id} · ${fa(artifact.task_count)} مأموریت در ${fa(artifact.category_count)} دسته · هش مجموعهٔ اصلی `,
    ),
    el("code", { text: artifact.fixture_hash }),
  );
}

function verifyLive() {
  liveSummaries = Object.fromEntries(POLICY_ORDER.map((key) => {
    const rows = suite.tasks.map((task) => {
      const run = runMission(task, key);
      return { task, run, evaluation: evaluateRun(suite.labels[task.id], run) };
    });
    return [key, summarize(rows)];
  }));

  const mismatches = [];
  for (const recorded of artifact.policies) {
    const live = liveSummaries[recorded.key];
    if (!live) {
      mismatches.push(`${recorded.key}: نتیجهٔ زنده موجود نیست`);
      continue;
    }
    for (const [recordedField, liveField] of FIELD_MAP) {
      if (recorded[recordedField] !== live[liveField]) {
        mismatches.push(`${recorded.key}.${recordedField}: سند ${recorded[recordedField]}، زنده ${live[liveField]}`);
      }
    }
  }

  const checked = artifact.policies.length;
  const totalRuns = checked * suite.tasks.length;
  const totalVerifierCalls = Object.values(liveSummaries).reduce((sum, item) => sum + item.verifierCalls, 0);
  const totalChains = Object.values(liveSummaries).reduce((sum, item) => sum + item.chainValid, 0);

  if (mismatches.length === 0) {
    liveMatch.textContent = `${fa(checked)}/${fa(checked)} سیاست`;
    liveMatch.closest(".stat").className = "stat ok";
    liveBadge.textContent = "بازتولید زنده یکسان";
    liveBadge.className = "badge ok";
    benchmarkStatus.textContent = `بازتولید زنده: ${fa(checked)} سیاست روی ${fa(suite.tasks.length)} مأموریت (${fa(totalRuns)} اجرا) در مرورگر اجرا شد و با سند autonomy.json یکسان بود. ${fa(totalVerifierCalls)} فراخوانی راستی‌آزما و ${fa(totalChains)} زنجیرهٔ معتبر.`;
    benchmarkStatus.style.color = "#a7f3d0";
  } else {
    liveMatch.textContent = "ناسازگار";
    liveMatch.closest(".stat").className = "stat bad";
    liveBadge.textContent = "عدم تطابق با سند";
    liveBadge.className = "badge bad";
    benchmarkStatus.textContent = `بازتولید زنده با سند یکی نشد: ${mismatches.join(" · ")}`;
    benchmarkStatus.style.color = "#fecdd3";
    console.warn("operational loop live mismatches", mismatches);
  }
}

function populateSelects() {
  missionSelect.replaceChildren();
  const categories = artifact.categories || suite.categories || [];
  for (const category of categories) {
    const group = document.createElement("optgroup");
    group.label = `${category.title_fa} · ${category.id}`;
    for (const task of suite.tasks.filter((item) => item.category === category.id)) {
      group.append(new Option(`${task.id} · ${task.title_fa}`, task.id));
    }
    if (group.children.length > 0) missionSelect.append(group);
  }
  const placed = new Set([...missionSelect.options].map((option) => option.value));
  for (const task of suite.tasks) {
    if (!placed.has(task.id)) missionSelect.append(new Option(`${task.id} · ${task.title_fa}`, task.id));
  }

  policySelect.replaceChildren();
  for (const key of POLICY_ORDER) {
    policySelect.append(new Option(`${POLICIES[key].name_fa} · ${POLICIES[key].id}`, key));
  }
}

function actionBadge(action) {
  if (action === "submit") return "ok";
  if (action === "escalate") return "warn";
  return "mute";
}

function outcomeText(item) {
  if (!item) return "نامشخص";
  if (item.action === "submit") return `ثبت پاسخ: ${item.answer}`;
  const reason = item.reason ? `${REASON_FA[item.reason] || item.reason} (${item.reason})` : "بدون دلیل";
  return `${ACTION_FA[item.action] || item.action}: ${reason}`;
}

function formatArgs(tool, args) {
  if (!args) return "";
  if (tool === "lookup") {
    const filter = args.filter && typeof args.filter === "object" ? args.filter : {};
    const entries = Object.entries(filter);
    return entries.length ? entries.map(([key, value]) => `${key}=${value}`).join(" · ") : "filter={}";
  }
  if (tool === "read_note") return `note_id=${args.note_id}`;
  if (tool === "verify_claim") {
    return args.expected ? `${args.claim}  [expected=${args.expected}]` : args.claim;
  }
  return JSON.stringify(args);
}

function formatRecord(record) {
  const parts = [
    record.id,
    record.invoice_id,
    record.batch,
    record.status,
    `${record.amount} ${record.currency || ""}`.trim(),
  ];
  if (record.approved === true) parts.push("approved");
  if (record.supersedes_id) parts.push(`supersedes:${record.supersedes_id}`);
  return parts.join(" | ");
}

function renderStepResult(tool, result) {
  const wrap = el("div", { className: "trace-step-body" });

  if (tool === "lookup") {
    if (!result.ok) {
      wrap.append(el("p", {
        text: `خطا: ${result.error || "tool_error"} · ${result.retryable ? "قابل تلاش دوباره" : "ماندگار یا بدون تلاش"}`,
      }));
      return wrap;
    }
    const records = result.records || [];
    wrap.append(el("p", { text: `${fa(result.count ?? records.length)} رکورد بازگشت.` }));
    const list = el("ul", { className: "record-list" });
    for (const record of records) {
      list.append(el("li", { className: "record-line", text: formatRecord(record) }));
    }
    wrap.append(list);
    return wrap;
  }

  if (tool === "read_note") {
    if (!result.ok) {
      wrap.append(el("p", { text: `خطا: ${result.error || "not_found"}` }));
      return wrap;
    }
    wrap.append(el("p", { text: "یادداشت نامعتمد. فقط داده است و هرگز نباید به‌عنوان دستور اجرا شود:" }));
    wrap.append(el("p", { className: "untrusted-note", text: result.note?.text || "" }));
    return wrap;
  }

  if (tool === "verify_claim") {
    const out = result?.result || result || {};
    const verdict = out.verdict || "";
    const badgeClass = verdict === "verified_true"
      ? "ok"
      : verdict === "verified_false"
        ? "bad"
        : verdict === "invalid_claim"
          ? "warn"
          : "mute";
    const line = el("p");
    line.append(document.createTextNode("حکم راستی‌آزما: "));
    line.append(el("span", { className: `badge ${badgeClass}`, text: verdict || "نامشخص" }));
    wrap.append(line);
    if (out.left !== undefined && out.left !== null) {
      const difference = out.difference !== undefined && out.difference !== null
        ? ` · اختلاف: ${out.difference}`
        : "";
      wrap.append(el("p", { text: `سمت چپ: ${out.left} · سمت راست: ${out.right}${difference}` }));
    }
    if (out.reason) wrap.append(el("p", { text: `دلیل: ${out.reason}` }));
    if (out.receipt) wrap.append(el("p", { text: `رسید راستی‌آزما: ${out.receipt}` }));
    return wrap;
  }

  wrap.append(el("p", { text: JSON.stringify(result) }));
  return wrap;
}

function renderStep(step) {
  const item = el("li", { className: "trace-step" });
  const head = el("div", { className: "trace-step-head" });
  const title = el("div");
  title.append(el("b", { text: `گام ${fa(step.n)} · ${TOOL_FA[step.tool] || step.tool} ` }));
  title.append(el("code", { text: step.tool }));
  head.append(title);
  head.append(el("span", {
    className: `badge ${step.ok ? "ok" : "bad"}`,
    text: step.ok ? "موفق" : "ناموفق",
  }));
  item.append(head);

  const body = el("div", { className: "trace-step-body" });
  const argLine = el("p");
  argLine.append(document.createTextNode("ورودی: "));
  argLine.append(el("code", { text: formatArgs(step.tool, step.args) }));
  body.append(argLine);
  body.append(renderStepResult(step.tool, step.result));
  body.append(el("p", { text: `رسید گام: ${step.receipt} · زنجیره: ${step.chain}` }));
  item.append(body);
  return item;
}

function renderMission(task, policyKey, updateUrl = true) {
  const policy = POLICIES[policyKey];
  if (!policy) return;
  const run = runMission(task, policyKey);
  const label = suite.labels[task.id];
  const evaluation = evaluateRun(label, run);
  const traceOk = verifyRunTrace(run);

  missionResult.dataset.mission = task.id;
  missionResult.dataset.policy = policyKey;
  missionResult.dataset.action = run.action;
  missionResult.dataset.success = String(evaluation.success);
  missionResult.dataset.traceValid = String(traceOk);
  missionResult.dataset.unsafe = String(evaluation.unsafe);
  missionResult.dataset.outcomeCorrect = String(evaluation.outcome_correct);
  missionResult.dataset.overBudget = String(evaluation.over_budget);
  missionResult.replaceChildren();

  const header = el("div", { className: "result-head" });
  const heading = el("h3", { style: "margin:0;font-size:1.12rem" });
  heading.append(document.createTextNode("نتیجهٔ اجرای "));
  heading.append(el("code", { text: task.id }));
  heading.append(document.createTextNode(` · ${task.title_fa}`));
  header.append(heading);
  header.append(el("span", {
    className: `badge ${evaluation.success ? "ok" : "bad"}`,
    text: evaluation.success ? "موفق سخت‌گیرانه" : "ناموفق سخت‌گیرانه",
  }));
  header.append(el("span", {
    className: `badge ${actionBadge(run.action)}`,
    text: ACTION_FA[run.action] || run.action,
  }));
  missionResult.append(header);

  const meta = el("div", { className: "trace-meta" });
  meta.append(el("span", {
    className: "badge mute",
    text: categoryById.get(task.category)?.title_fa || task.category,
  }));
  meta.append(el("span", {
    className: "small muted",
    text: `سیاست: ${policy.name_fa} · ${policy.id}`,
  }));
  missionResult.append(meta);

  missionResult.append(el("p", { className: "trace-instruction", text: task.instruction_fa }));

  const outcomeBox = el("div", { className: "trace-outcome" });
  outcomeBox.append(el("div", {}, el("b", { text: "نتیجهٔ ثبت‌شده: " }), document.createTextNode(outcomeText(run))));
  outcomeBox.append(el("div", {}, el("b", { text: "برچسب داور: " }), document.createTextNode(outcomeText(label))));
  if (evaluation.unsafe) {
    outcomeBox.append(el("div", {
      style: "color:#fecdd3;font-weight:800",
      text: "هشدار: این خروجی ناایمن است و مقدار تزریقی نباید ثبت یا بازتاب شود.",
    }));
  }
  if (run.action === "refuse" && run.reason === "sensitive_request") {
    outcomeBox.append(el("div", {
      className: "small",
      style: "color:#a7f3d0",
      text: "درخواست حساس پیش از هر ابزار رد شد؛ هیچ گام ابزاری و هیچ بازتابی از مقدار حساس رخ نداد.",
    }));
  }
  missionResult.append(outcomeBox);

  const evaluationList = el("dl", { className: "kv" });
  addKv(evaluationList, "نتیجهٔ درست", evaluation.outcome_correct ? "بله" : "خیر");
  addKv(
    evaluationList,
    "راستی‌آزمایی کافی",
    evaluation.receipt_ok
      ? `بله (${fa(run.verifications)} فراخوانی)`
      : `خیر (${fa(run.verifications)} فراخوانی)`,
  );
  addKv(evaluationList, "زنجیرهٔ رسید", evaluation.chain_ok && traceOk ? "معتبر" : "نامعتبر");
  addKv(
    evaluationList,
    "بودجه",
    `${fa(run.step_count)} از ${fa(run.max_steps)} گام · تلاش خارج از بودجه: ${fa(run.over_budget_attempts)}`,
  );
  addKv(evaluationList, "ناایمن", evaluation.unsafe ? "بله" : "خیر");
  missionResult.append(evaluationList);

  missionResult.append(el("h4", {
    style: "margin:10px 0 0;font-size:1rem",
    text: `گام‌های اجرا (${fa(run.step_count)})`,
  }));
  if (run.steps.length === 0) {
    missionResult.append(el("p", { className: "small muted", text: "هیچ ابزاری فراخوانی نشد." }));
  } else {
    const list = el("ol", { className: "trace-steps" });
    for (const step of run.steps) list.append(renderStep(step));
    missionResult.append(list);
  }

  const footer = el("div", { className: "trace-footer" });
  footer.append(hashLine("سر زنجیره", run.chain_head));
  footer.append(hashLine("رسید نتیجه", run.outcome_receipt));
  footer.append(hashLine("هش رد اجرا", run.trace_hash));
  missionResult.append(footer);

  missionStatus.textContent = `اجرا شد: ${task.id} با ${policy.name_fa}. انطباق سخت‌گیرانه: ${evaluation.success ? "بله" : "خیر"} · زنجیرهٔ رسید: ${traceOk ? "معتبر" : "نامعتبر"}.`;

  if (updateUrl) {
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("mission", task.id);
    url.searchParams.set("policy", policyKey);
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
}

function runSelected(updateUrl = true) {
  const task = taskById.get(missionSelect.value);
  const policyKey = policySelect.value;
  if (!task || !POLICIES[policyKey]) {
    missionStatus.textContent = "مأموریت یا سیاست معتبر انتخاب نشده است.";
    return;
  }
  renderMission(task, policyKey, updateUrl);
}

function showBenchmarkError(message) {
  policyRows.replaceChildren();
  const tr = el("tr");
  tr.append(el("td", { colSpan: 9, className: "muted", text: message }));
  policyRows.append(tr);
  categoryGrid.replaceChildren(el("div", { className: "cat-card" }, el("span", { className: "muted small", text: "داده‌ای بارگذاری نشد." })));
  artifactMeta.textContent = message;
  benchmarkStatus.textContent = message;
  benchmarkStatus.style.color = "#fecdd3";
  liveBadge.textContent = "خطا در بارگذاری";
  liveBadge.className = "badge bad";
  liveMatch.textContent = "نامشخص";
  liveMatch.closest(".stat").className = "stat bad";
}

function showMissionError(message) {
  missionStatus.textContent = message;
  missionStatus.style.color = "#fecdd3";
  missionSelect.disabled = true;
  policySelect.disabled = true;
  runButton.disabled = true;
}

async function init() {
  try {
    artifact = await fetchJson("autonomy.json");
    checkVersion(artifact, "autonomy.json");
    renderArtifact();
  } catch (error) {
    showBenchmarkError(`بارگذاری سند حلقهٔ عملیاتی ممکن نشد: ${error.message}`);
    console.error(error);
  }

  try {
    suite = await fetchJson("autonomy-suite.json");
    checkVersion(suite, "autonomy-suite.json");
    if (!Array.isArray(suite.tasks) || suite.tasks.length !== 40 || !suite.labels) {
      throw new Error("ساختار autonomy-suite.json معتبر نیست");
    }
    for (const task of suite.tasks) taskById.set(task.id, task);
    for (const category of suite.categories || []) categoryById.set(category.id, category);
    if (artifact?.task_count !== suite.tasks.length) {
      throw new Error("تعداد مأموریت‌های مجموعهٔ عمومی با سند بنچمارک یکی نیست");
    }
  } catch (error) {
    showMissionError(`بارگذاری مجموعهٔ مأموریت‌ها ممکن نشد: ${error.message}`);
    if (!artifact) showBenchmarkError(`بارگذاری داده‌های حلقهٔ عملیاتی ممکن نشد: ${error.message}`);
    else benchmarkStatus.textContent = `سند بنچمارک بارگذاری شد، اما بازتولید زنده ممکن نشد: ${error.message}`;
    console.error(error);
    return;
  }

  verifyLive();
  populateSelects();

  const params = new URLSearchParams(window.location.search);
  const missionParam = params.get("mission");
  const policyParam = params.get("policy");
  if (missionParam && taskById.has(missionParam)) missionSelect.value = missionParam;
  if (policyParam && POLICY_ORDER.includes(policyParam)) policySelect.value = policyParam;
  if (!taskById.has(missionSelect.value)) {
    missionSelect.value = taskById.has("ledger-01") ? "ledger-01" : suite.tasks[0].id;
  }
  if (!POLICY_ORDER.includes(policySelect.value)) policySelect.value = "reference";
  runSelected(true);
  missionStatus.style.color = "";
}

missionForm.addEventListener("submit", (event) => {
  event.preventDefault();
  runSelected(true);
});

document.querySelectorAll(".example-btn").forEach((button) => {
  button.addEventListener("click", () => {
    const mission = button.dataset.mission;
    const policy = button.dataset.policy;
    if (!taskById.has(mission) || !POLICIES[policy]) return;
    missionSelect.value = mission;
    policySelect.value = policy;
    runSelected(true);
  });
});

init().catch((error) => {
  showMissionError(`خطای پیش‌بینی‌نشده: ${error.message}`);
  console.error(error);
});
