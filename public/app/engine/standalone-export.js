// 独立可玩 HTML 导出：把剧本 + 紧凑运行时内联进单个文件，双击即玩（file:// 可用）
// 视觉语言与工坊一致：纸感画布 / 墨色三层 / 朱砂红强调 / 1px 细边框。

function embedJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/-->/g, '--\\u003e');
}

export function buildStandaloneHtml(script, meta = {}) {
  const title = script.title;
  const sub = [meta.sourceTitle && `改编自《${meta.sourceTitle}》`, meta.genre].filter(Boolean).join(' · ');
  const T = String(title).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${T} · 戏造原型</title>
<style>
:root{--paper:#faf7f1;--paper2:#f3eee2;--ink:#211c15;--ink2:#5c5346;--ink3:#8d8373;--line:#e0d9c8;--accent:#b3402a;--serif:"Noto Serif SC","Source Han Serif SC","Songti SC",STSong,SimSun,serif}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--paper);color:var(--ink);font:16px/1.9 system-ui,-apple-system,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;min-height:100vh}
.wrap{max-width:720px;margin:0 auto;padding:32px 20px 64px}
header{border-bottom:1px solid var(--line);padding-bottom:20px;margin-bottom:28px;display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
h1{font-family:var(--serif);font-size:26px;font-weight:700;letter-spacing:.06em}
.sub{color:var(--ink3);font-size:13px;margin-top:6px}
.brand{font-size:12px;color:var(--ink3);letter-spacing:.2em;border:1px solid var(--line);padding:3px 10px;border-radius:2px;white-space:nowrap}
.stats{display:flex;flex-wrap:wrap;gap:10px 28px;margin-bottom:22px}
.stat{min-width:150px;flex:1}
.stat .nm{display:flex;justify-content:space-between;font-size:12px;color:var(--ink2);margin-bottom:5px}
.bar{height:3px;background:var(--line);position:relative}
.bar i{position:absolute;left:0;top:0;bottom:0;background:var(--accent);transition:width .4s ease}
.scene{border:1px solid var(--line);background:#fffdf8;padding:26px 24px;border-radius:2px}
.speaker{font-family:var(--serif);color:var(--accent);font-size:13px;letter-spacing:.15em;margin-bottom:10px}
.text p{margin-bottom:.9em;text-align:justify}
.choices{margin-top:22px;display:flex;flex-direction:column;gap:10px}
.choice{text-align:left;font:inherit;font-size:15px;line-height:1.6;background:none;border:1px solid var(--line-strong,#c9c0ac);border-radius:2px;padding:11px 16px;cursor:pointer;color:var(--ink);transition:border-color .15s,background .15s}
.choice:hover:not(:disabled){border-color:var(--accent);background:#fbf3ee}
.choice:disabled{opacity:.45;cursor:not-allowed}
.choice .hint{display:block;font-size:12px;color:var(--ink3);margin-top:2px}
.next{margin-top:20px}
.next button{font:inherit;background:var(--accent);color:#fff;border:none;border-radius:2px;padding:9px 22px;cursor:pointer}
.next button:hover{background:#96341f}
.seal{margin:8px auto 18px;width:118px;height:118px;border:3px solid var(--accent);border-radius:4px;display:flex;align-items:center;justify-content:center;transform:rotate(-6deg);color:var(--accent);font-family:var(--serif);font-size:20px;font-weight:700;letter-spacing:.1em;text-align:center;padding:8px}
.ending-kind{ text-align:center;font-size:12px;color:var(--ink3);letter-spacing:.3em;margin-bottom:8px}
.ending p{text-align:justify}
.again{display:flex;gap:12px;justify-content:center;margin-top:24px}
.again button{font:inherit;border-radius:2px;padding:9px 22px;cursor:pointer}
.again .primary{background:var(--accent);border:1px solid var(--accent);color:#fff}
.again .ghost{background:none;border:1px solid var(--line-strong,#c9c0ac);color:var(--ink2)}
footer{margin-top:36px;border-top:1px solid var(--line);padding-top:14px;font-size:12px;color:var(--ink3);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
@media (max-width:520px){.wrap{padding-top:20px}.scene{padding:20px 16px}}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div><h1 id="title"></h1><div class="sub" id="sub"></div></div>
    <div class="brand">戏造 · 原型导出</div>
  </header>
  <div id="app"></div>
  <footer><span id="endings-note"></span><span>存档自动保存在本机浏览器</span></footer>
</div>
<script>
const SCRIPT = ${embedJson(script)};
const META = ${embedJson(sub)};
const SAVE_KEY = 'xizao.export.' + SCRIPT.title;
const E = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const $ = (id) => document.getElementById(id);
const clamp = (v, mi, ma) => Math.min(ma, Math.max(mi, v));
const sceneOf = (id) => SCRIPT.scenes.find((s) => s.id === id);
let state = null;
try { const raw = localStorage.getItem(SAVE_KEY); if (raw) { const s = JSON.parse(raw); if (s.gameTitle === SCRIPT.title && sceneOf(s.state.sceneId)) state = s.state; } } catch (e) { state = null; }
if (!state) reset();

function save(){ try { localStorage.setItem(SAVE_KEY, JSON.stringify({ v:1, gameTitle: SCRIPT.title, savedAt: Date.now(), state })); } catch (e) {} }
function reset(){ const keep = state ? state.unlockedEndings : []; const stats = {}; for (const s of SCRIPT.stats) stats[s.id] = s.init; state = { sceneId: SCRIPT.start, stats, path: [SCRIPT.start], unlockedEndings: keep || [], finished: false }; save(); }
function statDef(id){ return SCRIPT.stats.find((s) => s.id === id); }
function choicesView(){ const sc = sceneOf(state.sceneId); return (sc.choices || []).map((c, i) => { let met = true, hint = c.hint || ''; if (c.require) { const d = statDef(c.require.stat); met = (state.stats[c.require.stat] || 0) >= c.require.gte; hint = '需 ' + (d ? d.name : c.require.stat) + ' ≥ ' + c.require.gte; } return { i, c, met, hint }; }); }
function pick(i){ const v = choicesView().find((x) => x.i === i); if (!v || !v.met || state.finished) return; const c = v.c; for (const ef of (c.effects || [])) { const d = statDef(ef.stat); if (d) state.stats[ef.stat] = clamp(Math.round(state.stats[ef.stat] + ef.delta), d.min, d.max); } enter(c.next); }
function goNext(){ const sc = sceneOf(state.sceneId); if (sc.next) enter(sc.next); }
function enter(id){ const t = sceneOf(id); if (!t) return; state.path.push(id); state.sceneId = id; state.finished = !!t.ending; if (t.ending) { state.unlockedEndings = state.unlockedEndings.filter((e) => e.id !== id); state.unlockedEndings.push({ id, title: t.ending.title, kind: t.ending.kind || 'neutral' }); } save(); render(); }
function render(){ $('title').textContent = SCRIPT.title; $('sub').textContent = META || (SCRIPT.protagonist ? '主角：' + SCRIPT.protagonist.name : ''); const total = SCRIPT.scenes.filter((s) => s.ending).length; $('endings-note').textContent = '已解锁结局 ' + state.unlockedEndings.length + ' / ' + total; const app = $('app'); const sc = sceneOf(state.sceneId); let h = '<div class="stats">'; for (const d of SCRIPT.stats) { const v = state.stats[d.id] ?? d.init; const w = ((v - d.min) / (d.max - d.min)) * 100; h += '<div class="stat"><div class="nm"><span>' + E(d.name) + '</span><span>' + v + '</span></div><div class="bar"><i style="width:' + w + '%"></i></div></div>'; } h += '</div>'; if (sc.ending) { h += '<div class="ending"><div class="ending-kind">' + ({good:'善终',neutral:'中庸',bad:'警世'})[sc.ending.kind || 'neutral'] + '</div><div class="seal">' + E(sc.ending.title) + '</div>'; sc.text.forEach((p) => h += '<p>' + E(p) + '</p>'); h += '<div class="again"><button class="primary" onclick="reset();render()">再来一局</button></div></div>'; } else { h += '<div class="scene">'; if (sc.speaker) h += '<div class="speaker">' + E(sc.speaker) + '</div>'; sc.text.forEach((p) => h += '<p>' + E(p) + '</p>'); const cs = choicesView(); if (cs.length) { h += '<div class="choices">'; cs.forEach(({ c, met, hint }, i) => { h += '<button class="choice"' + (met ? '' : ' disabled') + ' onclick="pick(' + i + ')">' + E(c.text) + (hint && !met ? '<span class="hint">' + E(hint) + '</span>' : (c.effects && c.effects.length && met ? '<span class="hint">' + c.effects.map((e) => (e.delta > 0 ? '+' : '') + e.delta + ' ' + E(statDef(e.stat) ? statDef(e.stat).name : e.stat)).join('，') + '</span>' : '')) + '</button>'; }); h += '</div>'; } else if (sc.next) { h += '<div class="next"><button onclick="goNext()">继续</button></div>'; } h += '</div>'; } app.innerHTML = h; }
render();
</script>
</body>
</html>`;
}
