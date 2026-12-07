// 환율·종목·뉴스 공개 원천을 조회해 data/board.json에 저장합니다. 비밀키 없음.
// 원천 하나가 실패하면 그 섹션만 이전 저장값을 stale:true로 남깁니다.
import { readFile, writeFile } from "node:fs/promises";

const path = new URL("../data/board.json", import.meta.url);
const UA = { "user-agent": "Mozilla/5.0 (daily-board-collector)" };
const get = async (u) => {
  const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${u}`);
  return r;
};
const yahoo = async (sym) => {
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`;
  const m = (await (await get(u)).json()).chart.result[0].meta;
  if (typeof m.regularMarketPrice !== "number" || typeof m.chartPreviousClose !== "number") throw new Error(`schema ${sym}`);
  return { symbol: sym, price: m.regularMarketPrice, previous_close: m.chartPreviousClose,
    change_pct: +(((m.regularMarketPrice / m.chartPreviousClose) - 1) * 100).toFixed(2),
    currency: m.currency, exchange: m.fullExchangeName, market_time: new Date(m.regularMarketTime * 1000).toISOString(), source_url: u };
};
const KR = { "005930.KS": "삼성전자", "000660.KS": "SK하이닉스", "012450.KS": "한화에어로스페이스", "005380.KS": "현대차", "035720.KS": "카카오", "373220.KS": "LG에너지솔루션", "207940.KS": "삼성바이오로직스", "068270.KS": "셀트리온", "105560.KS": "KB금융", "000270.KS": "기아" };
const US = { NVDA: "엔비디아", TSLA: "테슬라", AVGO: "브로드컴", AMZN: "아마존", MSFT: "마이크로소프트", AAPL: "애플", GOOGL: "알파벳", META: "메타", AMD: "AMD", NFLX: "넷플릭스" };
const top5 = async (names) => {
  const rows = (await Promise.allSettled(Object.keys(names).map(yahoo))).filter((x) => x.status === "fulfilled").map((x) => ({ ...x.value, name: names[x.value.symbol] }));
  if (!rows.length) throw new Error("종목 조회 전부 실패");
  return rows.sort((a, b) => b.change_pct - a.change_pct).slice(0, 5);
};
const NEWS = { 증시: "증시", 경제: "경제", 산업: "산업", 글로벌: "국제 경제" };
const news = async () => {
  const out = [];
  for (const [cat, q] of Object.entries(NEWS)) {
    const u = `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:1d")}&hl=ko&gl=KR&ceid=KR:ko`;
    const xml = await (await get(u)).text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 2).map((m) => {
      const f = (t) => (m[1].match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`)) || [])[1] ?? "";
      const dec = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      return { category: cat, title: dec(f("title")), link: dec(f("link")), published_at: Number.isNaN(Date.parse(f("pubDate"))) ? null : new Date(f("pubDate")).toISOString(), source: dec(f("source")) };
    });
    out.push(...items);
  }
  if (!out.length) throw new Error("뉴스 0건");
  return out;
};

let prev = {};
try { prev = JSON.parse(await readFile(path, "utf8")); } catch {}
const next = { fetched_at: new Date().toISOString() };
const sec = async (k, fn) => {
  try { next[k] = { data: await fn(), fetched_at: new Date().toISOString(), stale: false }; console.log("ok", k); }
  catch (e) { next[k] = prev[k] ? { ...prev[k], stale: true, error: String(e.message) } : { data: null, stale: true, error: String(e.message) }; console.log("실패", k, e.message); }
};
await sec("exchange", () => yahoo("KRW=X"));
await sec("stocks_kr", () => top5(KR));
await sec("stocks_us", () => top5(US));
await sec("news", news);
await writeFile(path, JSON.stringify(next, null, 2) + "\n");
