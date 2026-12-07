// app.js — 저장된 실제 조회 결과(data/live-state.json)를 그대로 보여주고, 공개 fixture를 합성 재생합니다.
// 화면은 외부 API를 직접 부르지 않습니다. 실제 조회는 GitHub Actions(scripts/collect.mjs)가 하고 결과를 저장합니다.
import { resetEvaluationState, comparisonFor, recheck, kstLabel, ERROR_GUIDE, TIMEZONE } from "./lib/core.js";
import { runFixture, SEQUENCES, FIXTURE_FILES, LIVE_SOURCE } from "./lib/adapters.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const app = {
  view: "live",                    // live | replay
  live: null, liveError: null, liveLoadedAt: null,
  replay: resetEvaluationState(), replayLog: [], busy: false,
};

/* ---------------- 데이터 ---------------- */
async function loadLive() {
  try {
    const r = await fetch(`data/live-state.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    app.live = await r.json();
    app.liveError = null;
  } catch (e) {
    app.liveError = "저장된 조회 결과를 읽지 못했습니다: " + e.message;
  }
  app.liveLoadedAt = new Date().toISOString();
  render();
}

const fixtureCache = {};
async function loadFixture(id) {
  if (!fixtureCache[id]) {
    const r = await fetch(`fixtures/${FIXTURE_FILES[id]}`, { cache: "no-store" });
    if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
    fixtureCache[id] = await r.json();
  }
  return fixtureCache[id];
}

async function runIds(ids, { reset = false } = {}) {
  if (app.busy) return;
  app.busy = true;
  if (reset) { app.replay = resetEvaluationState(); app.replayLog = []; }
  render();
  try {
    for (const id of ids) {
      app.replayLog.push({ id, state: "running" });
      render();
      const fx = await loadFixture(id);
      app.replay = await runFixture(app.replay, fx);
      const st = app.replay.status;
      const ok = st.freshness === fx.expected.freshness && st.error_code === fx.expected.error_code &&
        app.replay.daily_readings.length === fx.expected.row_count &&
        (app.replay.current_reading?.normalized_value ?? null) === fx.expected.stored_value;
      app.replayLog[app.replayLog.length - 1] = { id, state: "done", status: `${st.freshness}/${st.error_code}`, rows: app.replay.daily_readings.length, matchesExpected: ok };
    }
  } finally {
    app.busy = false;
    render();
  }
}

function resetReplay() {
  app.replay = resetEvaluationState();
  app.replayLog = [];
  render();
}

/* 다시 시도: 합성 재생에서는 공개 asset T04-RECOVER-D2, 실제 화면에서는 저장된 최신 결과를 다시 읽음 */
function retry() {
  if (app.view === "replay") return runIds(["T04-RECOVER-D2"]);
  return loadLive();
loadBoard();
}

/* ---------------- 화면 (디자인의 날씨 카드·푸터 칸에 값을 채움) ---------------- */
const fmt = (v) => (typeof v === "number" ? String(v) : "—");

function deltaText(c) {
  if (!c || c.state === "insufficient") return "전일 비교 불가 · 앞 날짜 기록 없음";
  if (c.state === "unit_mismatch") return "전일 비교 불가 · 단위 다름";
  const sign = c.signed > 0 ? "+" : c.signed < 0 ? "−" : "±";
  return `${c.is_yesterday ? "어제 대비" : `직전 기록(${c.previous_date}) 대비`} ${sign}${Math.abs(c.signed)} ${c.unit}`;
}
const link = (u) => `<a href="${esc(u)}" target="_blank" rel="noopener" style="color:inherit">${esc(u)}</a>`;

function dailyHtml(s) {
  const rows = s.daily_readings.map((r) => `<div class="mono" data-record-id="${esc(r.record_id)}">${esc(r.record_date)} · ${r.raw ? `원자료 ${esc(r.raw.path)}=${esc(JSON.stringify(r.raw.value))} → ` : ""}저장 ${fmt(r.normalized_value)} ${esc(r.unit)} · 관측 ${esc(kstLabel(r.reading.source_time) ?? "없음")} · ${link(r.reading.source_url)}</div>`).join("");
  if (s.daily_readings.length < 2) return `${rows}<div>서로 다른 ${TIMEZONE} 날짜 기록이 2건이 되면 전일 변화값을 다시 계산합니다. 지금 ${s.daily_readings.length}건입니다.</div>`;
  const rc = recheck(s);
  const ok = (m) => (m ? "일치" : "불일치");
  return `${rows}${rc.rows.map((x) => `<div class="mono">${esc(x.record_date)}: 저장 ${fmt(x.stored_value)} → 화면 ${fmt(x.stored_value)} ${ok(x.match)}</div>`).join("")}<div class="mono">변화 ${fmt(rc.rows.at(-1).stored_value)} − ${fmt(rc.rows.at(-2).stored_value)} = ${rc.delta.independent} ${esc(rc.delta.unit)} · 화면 ${rc.delta.shown} ${ok(rc.delta.match)}</div>`;
}

function render() {
  const live = app.view === "live";
  $("mode-btn").textContent = live ? "합성 재생" : "실제 조회로 돌아가기";
  const s = live ? app.live : app.replay;
  const cur = s?.current_reading;
  const st = s?.status;
  const stale = st?.freshness === "stale";
  const g = stale ? ERROR_GUIDE[st.error_code] : null;
  const latestRow = cur ? s.daily_readings.find((r) => r.record_date === cur.record_date) : null;
  const comp = latestRow ? comparisonFor(s.daily_readings, latestRow) : null;

  $("w-temp").innerHTML = cur ? `${fmt(cur.normalized_value)}<span>${esc(cur.unit)}</span>` : "—";
  $("w-desc").textContent = !s ? "불러오는 중…"
    : !cur ? "아직 정상 조회된 값이 없습니다"
    : `${live ? "지상 2m 기온" : "합성 지표"} · ${deltaText(comp)}${stale ? " · 오래된 값(stale)" : ""}`;
  $("w-meta").innerHTML = cur ? [
    ["출처 시각", cur.source_time ? kstLabel(cur.source_time) : "원천이 시각을 주지 않음"],
    ["조회 시각", kstLabel(cur.fetched_at)],
    ["기준 시간대", cur.record_timezone],
    ["상태", `${st.freshness} · ${st.error_code}`],
  ].map(([k, v]) => `<span>${k}<b>${esc(v)}</b></span>`).join("") : "";

  const errMsg = live && app.liveError ? { title: "저장된 조회 결과를 읽지 못했습니다", what: app.liveError, next: "잠시 뒤 다시 읽어 보세요." } : g;
  $("w-err").hidden = !errMsg;
  $("w-err").innerHTML = errMsg ? `<strong>${esc(errMsg.title)}</strong> ${esc(errMsg.what)}${s?.last_run?.retry_after_seconds ? ` Retry-After ${s.last_run.retry_after_seconds}초.` : ""}<br>다음 행동 · ${esc(errMsg.next)} <button type="button" class="filter" data-action="retry">다시 시도${live ? "" : " (T04-RECOVER-D2 재생)"}</button>` : "";

  $("w-daily-body").innerHTML = s ? dailyHtml(s) : "";
  $("f-src").innerHTML = cur
    ? `${live ? "" : "합성 재생(실제 데이터 아님) · "}출처 ${esc(cur.source_name)} · ${link(cur.source_url)}${live && app.liveLoadedAt ? ` · 화면 읽은 시각 ${esc(kstLabel(app.liveLoadedAt))}` : ""}`
    : "출처 없음";
}

/* ---------------- 환율·종목·뉴스 (data/board.json, scripts/collect-board.mjs가 저장) ---------------- */
const num = (v, d = 2) => v.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%`;
const tone = (v) => (v < 0 ? "var(--blue)" : "var(--red)"); // 한국식: 상승 빨강, 하락 파랑
const EX = (n) => (/nasdaq/i.test(n) ? "NASDAQ" : /^kse$/i.test(n) ? "KOSPI" : /^ko[eq]$/i.test(n) ? "KOSDAQ" : n);
const staleTag = (x) => (x?.stale ? " · 오래된 값" : "");

function renderBoard(b) {
  const fx = b.exchange?.data;
  if (fx) {
    $("fx-value").textContent = num(fx.price);
    $("fx-change").textContent = pct(fx.change_pct);
    $("fx-change").style.color = tone(fx.change_pct);
    $("fx-note").textContent = `달러 · 전일 대비${staleTag(b.exchange)}`;
  }
  const row = (m, x, i) => `<div class="stock" data-market-row="${m}"><span class="rank">${String(i + 1).padStart(2, "0")}</span><div><div class="stock-name">${esc(x.name)}</div><div class="ticker">${esc(x.symbol.replace(/\.K[SQ]$/, ""))} · ${esc(EX(x.exchange))}</div></div><div><div class="stock-price">${m === "kr" ? num(x.price, 0) + "원" : "$" + num(x.price)}</div><div class="stock-change" style="color:${tone(x.change_pct)}">${x.change_pct < 0 ? "▼" : "▲"} ${pct(x.change_pct).replace(/^[+−]/, "")}</div></div></div>`;
  $("stock-list").innerHTML = (b.stocks_kr?.data ?? []).map((x, i) => row("kr", x, i)).join("") + (b.stocks_us?.data ?? []).map((x, i) => row("us", x, i)).join("");
  const cls = { 증시: "market", 경제: "economy", 글로벌: "world", 산업: "market" };
  $("news-list").innerHTML = (b.news?.data ?? []).map((n) => `<li class="news-item" data-news-category="${esc(n.category)}"><span class="category ${cls[n.category] ?? ""}">${esc(n.category)}</span><span class="headline"><a href="${esc(n.link)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">${esc(n.title)}</a></span><span class="arrow">›</span></li>`).join("");
  window.boardUi.apply();
}
async function loadBoard() {
  try {
    const r = await fetch(`data/board.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    renderBoard(await r.json());
  } catch (e) { console.warn("board.json 읽기 실패", e); }
}

/* ---------------- 이벤트 ---------------- */
function setView(v) {
  app.view = v === "replay" ? "replay" : "live";
  if (location.hash !== "#" + app.view) history.replaceState(null, "", "#" + app.view);
  render();
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-action=retry]")) return retry();
  if (!e.target.closest("[data-action=mode]")) return;
  if (app.view === "replay") return setView("live");
  setView("replay");
  runIds(SEQUENCES.recovery.slice(0, 3), { reset: true }); // D1-A → D1-B → TIMEOUT, 이후 "다시 시도"로 D2
});
window.addEventListener("hashchange", () => setView(location.hash.slice(1)));
/* 자동 확인용 공개 함수 (합성 상태만 다룸) */
window.T04 = Object.freeze({
  reset: () => { setView("replay"); resetReplay(); return app.replay; },
  run: async (id) => { setView("replay"); await runIds([id]); return app.replay; },
  runSequence: async (ids) => { setView("replay"); await runIds(ids, { reset: true }); return app.replay; },
  retry: async () => { await retry(); return app.view === "replay" ? app.replay : app.live; },
  state: () => JSON.parse(JSON.stringify(app.view === "replay" ? app.replay : app.live)),
  view: setView,
});
setView(location.hash.slice(1) || "live");
loadLive();
loadBoard();

/* 열어 둔 화면도 1시간마다 저장 결과를 다시 읽음 */
setInterval(() => { loadLive(); loadBoard(); }, 3600000);
