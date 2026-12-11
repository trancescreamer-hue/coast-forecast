/* 海況予報の計算と表示（Mac版 build_email.py を JavaScript に移したもの）
   データ：Open-Meteo（気象・波浪）、気象庁（府県予報・潮位表）。どれもキー不要でブラウザから直接取得できる */
(function (G) {
  "use strict";

  const IBARAKI = [
    { name: "三浜海岸", area: "鹿嶋市", lat: 35.97, lon: 140.67, tide: [["D2", "鹿島"]], jmaArea: "南部" },
    { name: "大竹海岸", area: "鉾田市", lat: 36.13, lon: 140.58, tide: [["D3", "大洗"]], jmaArea: "南部" },
    { name: "久慈川河口", area: "日立市・東海村", lat: 36.49, lon: 140.62, tide: [["D1", "日立"]], jmaArea: "北部" },
    { name: "大津港", area: "北茨城市・港内", lat: 36.83, lon: 140.80, tide: [["ON", "小名浜"]], jmaArea: "北部", harbor: true },
  ];
  const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];
  const SURF_POP = { "大竹海岸": 1.0, "三浜海岸": 0.8, "久慈川河口": 0.7 };
  const HOLIDAYS = new Set([
    "2026-01-01", "2026-01-12", "2026-02-11", "2026-02-23", "2026-03-20", "2026-04-29", "2026-05-04", "2026-05-05",
    "2026-05-06", "2026-07-20", "2026-08-11", "2026-09-21", "2026-09-22", "2026-09-23", "2026-10-12", "2026-11-03",
    "2026-11-23", "2027-01-01", "2027-01-11", "2027-02-11", "2027-02-23", "2027-03-22", "2027-04-29", "2027-05-03",
    "2027-05-04", "2027-05-05", "2027-07-19", "2027-08-11", "2027-09-20", "2027-09-23", "2027-10-11", "2027-11-03",
    "2027-11-23",
  ]);
  const DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東",
    "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];
  const ARROWS = ["↓", "↙", "←", "↖", "↑", "↗", "→", "↘"]; // 風が吹いていく向き
  const TIDE_F = { "大潮": 1.0, "中潮": 0.85, "小潮": 0.6, "長潮": 0.45, "若潮": 0.55 };
  const FISH_TEMPS = [["ヒラメ", 13, 20, 10, 24], ["マゴチ", 18, 26, 15, 28], ["シーバス", 12, 22, 8, 27], ["青物", 18, 24, 15, 27]];
  const LEVELS = [[7.5, "🤩", "🐟🐟🐟🐟", "爆釣モード！"], [6.0, "😆", "🐟🐟🐟", "チャンス！"],
    [4.5, "😊", "🐟🐟", "いけるかも"], [3.0, "🙂", "🐟", "ぼちぼち"], [0.0, "😴", "", "おやすみ…"]];

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Python と同じ丸め（ちょうど半分のときは偶数側。例：12.5→12、2.25→2.2）。Mac版と表示をそろえるため
  function pyFixed(v, n) {
    const ex = Math.abs(v).toFixed(n + 30);            // 実際の値を十分な桁まで
    const rest = ex.slice(ex.indexOf(".") + 1 + n);
    if (/^50*$/.test(rest)) {                            // ちょうど半分のときだけ偶数側へ
      const base = ex.slice(0, ex.indexOf(".") + 1 + n).replace(/\.$/, "");
      const last = +base.replace(".", "").slice(-1);
      const down = last % 2 === 0;
      const r = down ? +base : +base + 10 ** -n;
      return (v < 0 && r !== 0 ? "-" : "") + r.toFixed(n);
    }
    return v.toFixed(n);
  }
  const f1 = (v) => pyFixed(v, 1), f0 = (v) => pyFixed(v, 0);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const notNull = (a) => a.filter((x) => x !== null && x !== undefined);
  const r1 = (v) => +pyFixed(v, 1);
  const angdiff = (a, b) => Math.abs((((a - b + 180) % 360) + 360) % 360 - 180);

  async function getJSON(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  }
  function addDays(iso, n) {
    const [y, m, d] = iso.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return t.toISOString().slice(0, 10);
  }

  // ---- データ取得 ----
  async function fetchSpot(lat, lon, day, mlat, mlon) {
    const d0 = addDays(day, -2);
    const q = `latitude=${lat}&longitude=${lon}&timezone=Asia%2FTokyo&start_date=${d0}&end_date=${day}`;
    const mq = `latitude=${mlat ?? lat}&longitude=${mlon ?? lon}&timezone=Asia%2FTokyo&start_date=${d0}&end_date=${day}`;
    const [w, m] = await Promise.all([
      getJSON("https://api.open-meteo.com/v1/forecast?" + q +
        "&hourly=temperature_2m,weather_code,precipitation,wind_speed_10m,wind_direction_10m,wind_gusts_10m&daily=sunrise,sunset&wind_speed_unit=ms"),
      getJSON("https://marine-api.open-meteo.com/v1/marine?" + mq +
        "&hourly=wave_height,wave_period,wave_direction,sea_level_height_msl,sea_surface_temperature,swell_wave_height,wind_wave_height"),
    ]);
    const pr = w.hourly.precipitation.slice(0, 48).map((x) => x || 0);
    const ps = notNull(m.hourly.sea_surface_temperature.slice(24, 48));
    const extra = { rain48: sum(pr), sst_prev: ps.length ? sum(ps) / ps.length : null };
    for (const src of [w.hourly, m.hourly]) for (const k in src) src[k] = src[k].slice(48, 72);
    for (const k in w.daily) w.daily[k] = w.daily[k].slice(2);
    w.extra = extra;
    return [w, m];
  }

  const tideCache = {};
  async function jmaTide(code, day) {
    const [y, mo, d] = day.split("-").map(Number);
    const key = code + y;
    try {
      if (!tideCache[key]) {
        tideCache[key] = fetch(`https://www.data.jma.go.jp/kaiyou/data/db/tide/suisan/txt/${y}/${code}.txt`)
          .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })
          .then((t) => t.split(/\r?\n/));
      }
      const lines = await tideCache[key];
      const tag = String(y % 100).padStart(2, "0") + String(mo).padStart(2, " ") + String(d).padStart(2, " ") + code;
      const line = lines.find((l) => l.slice(72, 80) === tag);
      if (!line) return null;
      const hourly = [];
      for (let i = 0; i < 24; i++) hourly.push(parseInt(line.slice(i * 3, i * 3 + 3), 10) / 100);
      const ext = [];
      for (const [kind, base] of [["満潮", 80], ["干潮", 108]]) {
        for (let j = 0; j < 4; j++) {
          const seg = line.slice(base + j * 7, base + j * 7 + 7);
          if (seg.slice(0, 4) === "9999" || !seg.trim()) continue;
          const hhmm = seg.slice(0, 4).replace(/ /g, "0");
          ext.push([kind, `${hhmm.slice(0, 2)}:${hhmm.slice(2)}`, parseInt(seg.slice(4, 7), 10) / 100]);
        }
      }
      ext.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      return [hourly, ext];
    } catch (e) {
      delete tideCache[key];
      return null;
    }
  }

  function jtxt(t) {
    for (const [a, b] of [["　海上　では　", "、海上では "], ["　まで　", "まで "], ["　から　", "から "],
      ["　うねり　を伴う", "（うねりを伴う）"], ["　後　", " のち "], ["　", " "]]) t = t.split(a).join(b);
    return t.split(" 後 ").join(" のち ").trim();
  }
  async function jmaForecast(day, office) {
    try {
      const d = (await getJSON(`https://www.jma.go.jp/bosai/forecast/data/forecast/${office}.json`))[0];
      const ts = d.timeSeries[0];
      const idx = ts.timeDefines.findIndex((t) => t.slice(0, 10) === day);
      if (idx < 0) return null;
      const res = {};
      for (const a of ts.areas) {
        const o = {};
        for (const k of ["weathers", "winds", "waves"]) if (a[k] && a[k].length > idx) o[k] = jtxt(a[k][idx]);
        res[a.area.name] = o;
      }
      const rt = d.reportDatetime;
      return { areas: res, issued: `${+rt.slice(5, 7)}/${+rt.slice(8, 10)} ${+rt.slice(11, 13)}時発表` };
    } catch (e) { return null; }
  }
  function jmaAlerts(f) {
    const out = [];
    const wave = (f.waves || "").replace(/[０-９．]/g, (c) => "0123456789."["０１２３４５６７８９．".indexOf(c)]);
    const nums = (wave.match(/\d+(?:\.\d+)?/g) || []).map(Number);
    if (nums.length && Math.max(...nums) >= 3) out.push(`🌊 気象庁 波${Math.max(...nums)}m予報`);
    if (/(?<!やや)強く/.test(f.winds || "")) out.push("💨 気象庁 強い風の予報");
    return out;
  }
  function jmaBox(jf, pref, want) {
    if (!jf) return "";
    const areas = jf.areas;
    const names = want.filter((n) => n in areas);
    if (!names.length) return "";
    const same = names.length === 2 && JSON.stringify(areas[names[0]]) === JSON.stringify(areas[names[1]]);
    const groups = same ? [[names.join("・"), areas[names[0]]]] : names.map((n) => [n, areas[n]]);
    let rows = "";
    for (const [n, f] of groups) {
      rows += `<div style="margin-top:6px;font-weight:bold;color:#0b2a5b;">${esc(pref + n)}</div>` +
        `<div>☁️ ${esc(f.weathers || "-")}</div><div>💨 ${esc(f.winds || "-")}</div><div>🌊 波 ${esc(f.waves || "-")}</div>`;
    }
    return '<tr><td style="padding:12px 12px 0;"><table width="100%" cellpadding="0" cellspacing="0"><tr>' +
      '<td bgcolor="#eef4fc" style="background:#eef4fc;border:1px solid #c5d6ee;border-radius:10px;padding:10px 12px;color:#1a2433;font-size:12px;line-height:1.6;">' +
      `<div style="font-size:13px;font-weight:bold;color:#0b2a5b;">🗾 気象庁の予報 <span style="font-size:10px;color:#6b7a90;font-weight:normal;">${esc(jf.issued)}</span></div>` +
      rows + "</td></tr></table></td></tr>";
  }

  // ---- 計算 ----
  function alerts(w, m) {
    const wh = w.hourly, mh = m.hourly, out = [];
    if (wh.weather_code.some((c) => c !== null && c >= 95)) out.push("⚡ 雷の予報");
    const wv = notNull(mh.wave_height);
    if (wv.length && Math.max(...wv) >= 2.5) out.push(`🌊 高波 最大${f1(Math.max(...wv))}m`);
    const g = notNull(wh.wind_gusts_10m);
    if (g.length && Math.max(...g) >= 15) out.push(`💨 突風 最大${f0(Math.max(...g))}m/s`);
    return out;
  }
  const sub = (txt, color = "#5b6b85") => `<div style="color:${color};font-size:10px;white-space:nowrap;">${txt}</div>`;
  function wx(code) {
    if (code === 0) return ["☀️", "晴れ"];
    if (code === 1 || code === 2) return ["🌤", "晴時々曇"];
    if (code === 3) return ["☁️", "曇り"];
    if (code === 45 || code === 48) return ["🌫", "霧"];
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return ["☔", "雨"];
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ["❄️", "雪"];
    if (code >= 95) return ["⛈", "雷雨"];
    return ["☁️", "曇り"];
  }
  const wdir = (deg) => [DIRS[Math.round(deg / 22.5) % 16], ARROWS[Math.round(deg / 45) % 8]];
  const windColor = (v) => (v >= 10 ? "#d62828" : v >= 7 ? "#e07800" : v >= 4 ? "#c99a00" : "#1a2433");
  const waveColor = (v) => (v >= 2.0 ? "#d62828" : v >= 1.2 ? "#e07800" : v >= 0.6 ? "#1f9d55" : "#2f7fd8");

  function tideExtrema(times, lv) {
    const out = [];
    for (let i = 1; i < lv.length - 1; i++) {
      if (lv[i] == null || lv[i - 1] == null || lv[i + 1] == null) continue;
      if (lv[i] > lv[i - 1] && lv[i] >= lv[i + 1]) out.push(["満潮", times[i].slice(11, 16), lv[i]]);
      if (lv[i] < lv[i - 1] && lv[i] <= lv[i + 1]) out.push(["干潮", times[i].slice(11, 16), lv[i]]);
    }
    return out;
  }
  function tideBars(lv, srH, ssH) {
    const vals = notNull(lv.slice(0, 24));
    const lo = Math.min(...vals), hi = Math.max(...vals), H = 70;
    let cells = "";
    lv.slice(0, 24).forEach((v, h) => {
      const bh = v != null ? 8 + Math.trunc(((v - lo) / (hi - lo || 1)) * (H - 8)) : 0;
      const bg = srH <= h && h < ssH ? "#e3edf9" : "#c9d5e6";
      cells += `<td valign="bottom" bgcolor="${bg}" style="padding:0 1px;"><table width="100%" cellpadding="0" cellspacing="0">` +
        `<tr><td height="${H - bh}" style="font-size:1px;line-height:${H - bh}px;">&nbsp;</td></tr>` +
        `<tr><td height="${bh}" bgcolor="#f0b400" style="font-size:1px;line-height:${bh}px;background:#f0b400;">&nbsp;</td></tr></table></td>`;
    });
    let labels = "";
    for (let h = 0; h < 24; h += 3) labels += `<td colspan="3" style="font-size:9px;color:#5b6b85;padding-top:2px;">${h}</td>`;
    return `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;table-layout:fixed;"><tr>${cells}</tr><tr>${labels}</tr></table>`;
  }

  const SYNODIC = 29.530588853;
  function moonAge(day) {
    const [y, m, d] = day.split("-").map(Number);
    const noon = Date.UTC(y, m - 1, d, 3, 0); // 日本時間正午
    const nm = Date.UTC(2000, 0, 6, 18, 14);
    return ((((noon - nm) / 86400000) % SYNODIC) + SYNODIC) % SYNODIC;
  }
  function tideName(age) {
    for (const [lim, n] of [[2.5, "大潮"], [6.5, "中潮"], [8.5, "小潮"], [9.5, "長潮"], [10.5, "若潮"], [12.5, "中潮"],
      [16.5, "大潮"], [20.5, "中潮"], [23.5, "小潮"], [24.5, "長潮"], [25.5, "若潮"], [27.5, "中潮"]]) if (age < lim) return n;
    return "大潮";
  }
  function wavePenalty(v) {
    const pts = [[1.2, 1.0], [1.5, 0.8], [2.0, 0.4], [2.5, 0.2]];
    if (v <= pts[0][0]) return 1.0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      if (v <= x1) return y0 + ((y1 - y0) * (v - x0)) / (x1 - x0);
    }
    return 0.2;
  }
  const onshorePenalty = (deg, ws, sea) => (deg != null && angdiff(deg, sea) <= 50 && ws >= 5 ? 0.85 : 1.0);

  function biHourly(lv, ws, wv, srMin, ssMin, tname, wd, harbor, sea) {
    const moves = [];
    for (let h = 0; h < 24; h++) {
      const a = lv[Math.max(h - 1, 0)], b = lv[Math.min(h + 1, lv.length - 1)];
      moves.push(a != null && b != null ? Math.abs(b - a) : 0);
    }
    const mmax = Math.max(...moves) || 1;
    const out = [];
    for (let h = 0; h < 24; h++) {
      let s = (3.5 * moves[h]) / mmax + 2.0 * TIDE_F[tname];
      s += 2.0 * Math.max(0, Math.min(1, (12 - ws[h]) / 9));
      const v = wv[h] != null ? wv[h] : 1.0;
      const wf = v < 0.5 ? 0.6 + (v / 0.5) * 0.4 : v <= 1.2 ? 1.0 : Math.max(0, 1 - (v - 1.2) / 1.8);
      s += 1.5 * wf;
      const t = h * 60 + 30;
      s += Math.min(Math.abs(t - srMin), Math.abs(t - ssMin)) <= 90 ? 1.0 : 0.3;
      if (harbor) s *= wavePenalty(v - 0.8) * (onshorePenalty(wd[h], ws[h], sea) < 1 ? 0.95 : 1.0);
      else s *= wavePenalty(v) * onshorePenalty(wd[h], ws[h], sea);
      out.push(r1(s));
    }
    return out;
  }
  const biColor = (v) => (v >= 7.5 ? "#d62828" : v >= 6 ? "#e07800" : v >= 4.5 ? "#c99a00" : "#2f7fd8");
  const tsureLevel = (v) => LEVELS.find((l) => v >= l[0]).slice(1);
  function biBadge(v, size) {
    return '<table cellpadding="0" cellspacing="0" style="display:inline-table;vertical-align:middle;"><tr>' +
      '<td bgcolor="#f5d547" style="background:#f5d547;color:#000;font-weight:bold;text-align:center;padding:3px 7px;border-radius:10px;line-height:1.1;white-space:nowrap;">' +
      `<div style="font-size:9px;letter-spacing:1px;">ツレルン</div><div style="font-size:${size}px;">${tsureLevel(v)[0]}${f1(v)}</div></td></tr></table>`;
  }
  function tsureStrip(v) {
    const [face, fish, word] = tsureLevel(v);
    return '<tr><td bgcolor="#fff6d6" style="background:#fff6d6;padding:7px 14px;color:#7a5200;font-size:13px;font-weight:bold;">' +
      `<span style="font-size:20px;">${face}</span> ツレルン ${f1(v)}　${word}　<span style="font-size:16px;">${fish}</span></td></tr>`;
  }
  function isHoliday(day) {
    const [y, m, d] = day.split("-").map(Number);
    const wdN = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return wdN === 0 || wdN === 6 || HOLIDAYS.has(day) || (m === 12 && d >= 29) || (m === 1 && d <= 3);
  }
  function surfCrowd(sp, w, m, day) {
    if (sp.harbor) return [["港内なので影響なし", "⚓", "#1f9d55"], "サーフィン不可"];
    const wh = w.hourly, mh = m.hourly, sc = [];
    for (let h = 5; h < 12; h++) {
      const v = mh.wave_height[h];
      if (v == null) continue;
      const p = mh.wave_period[h] || 0;
      const hf = v >= 0.6 && v <= 2.0 ? 1.0 : v >= 0.4 && v < 0.6 ? 0.5 : v > 2.0 && v <= 2.5 ? 0.6 : 0.15;
      const pf = p >= 9 ? 1.0 : p >= 7 ? 0.8 : 0.5;
      const wd = wh.wind_direction_10m[h], ws = wh.wind_speed_10m[h];
      let wf;
      if (ws < 3 || angdiff(wd, sp.sea + 180) <= 70) wf = 1.0;
      else if (angdiff(wd, sp.sea) <= 50 && ws >= 6) wf = 0.4;
      else wf = 0.7;
      sc.push(hf * pf * wf);
    }
    const good = sc.length ? sum(sc) / sc.length : 0;
    const hol = isHoliday(day);
    const score = good * (hol ? 1.0 : 0.45) * (SURF_POP[sp.name] ?? 0.8);
    const lv = score >= 0.5 ? ["多い", "🏄🏄🏄", "#d62828"] : score >= 0.28 ? ["やや多い", "🏄🏄", "#e07800"] : ["少なめ", "🏄", "#1f9d55"];
    const reason = (hol ? "休日" : "平日") + "・" + (good >= 0.6 ? "波が良い" : good >= 0.35 ? "波はまずまず" : "波がいまいち");
    return [lv, reason];
  }
  function fishTempHtml(t) {
    let cells = "";
    for (const [nm, lo, hi, lo2, hi2] of FISH_TEMPS) {
      const [mk, c, bg] = lo <= t && t <= hi ? ["◎", "#1f9d55", "#e6f6ec"] : lo2 <= t && t <= hi2 ? ["△", "#e07800", "#fdf1e1"] : ["×", "#8a96a8", "#eef1f5"];
      cells += `<td width="25%" bgcolor="${bg}" style="background:${bg};text-align:center;border-radius:8px;padding:4px 1px;white-space:nowrap;font-size:11px;color:#3d4d66;">${nm} ` +
        `<span style="color:${c};font-weight:bold;font-size:13px;">${mk}</span></td>`;
    }
    return '<tr><td style="padding:6px 12px 0;"><div style="color:#3d4d66;font-size:12px;padding:0 2px 3px;">' +
      `🌡 水温${f1(t)}℃ の魚別の目安</div><table width="100%" cellpadding="0" cellspacing="3"><tr>${cells}</tr></table></td></tr>`;
  }

  async function spotCard(sp, w, m, tname, day) {
    const wh = w.hourly, mh = m.hourly, d = w.daily;
    const sr = d.sunrise[0].slice(11, 16), ss = d.sunset[0].slice(11, 16);
    const srH = +sr.slice(0, 2), ssH = +ss.slice(0, 2);
    let jt = null, sname = "";
    for (const [code, nm] of sp.tide || []) { jt = await jmaTide(code, day); sname = nm; if (jt) break; }
    let lv, ext, tideSrc;
    if (jt) { [lv, ext] = jt; tideSrc = `気象庁 潮位表（${esc(sname)}）`; }
    else { lv = mh.sea_level_height_msl; ext = tideExtrema(mh.time, lv); tideSrc = "数値モデル推定（気象庁データ取得失敗）"; }
    const waves = notNull(mh.wave_height), winds = wh.wind_speed_10m;
    const sst = notNull(mh.sea_surface_temperature);
    const sstNow = sst.length ? sum(sst) / sst.length : 0;
    const ex = w.extra || {};
    let sstSub = "";
    if (ex.sst_prev != null && sst.length) {
      const dd = sstNow - ex.sst_prev;
      sstSub = sub(`前日比 ${dd > 0.05 ? "▲" : dd < -0.05 ? "▼" : "±"}${f1(Math.abs(dd))}`, dd >= 0.5 ? "#d62828" : dd <= -0.5 ? "#2f7fd8" : "#5b6b85");
    }
    let imax = null;
    for (let i = 0; i < 24; i++) if (mh.wave_height[i] != null && (imax === null || mh.wave_height[i] > mh.wave_height[imax])) imax = i;
    const sw = imax !== null && mh.swell_wave_height ? mh.swell_wave_height[imax] : null;
    const ww = imax !== null && mh.wind_wave_height ? mh.wind_wave_height[imax] : null;
    const lvlColor = (v, s) => (v >= s[2] ? "#d62828" : v >= s[1] ? "#e07800" : v >= s[0] ? "#c99a00" : "#1f9d55");
    const waveSub = sw != null && ww != null
      ? '<div style="font-size:10px;white-space:nowrap;font-weight:bold;">' +
        `<span style="color:${lvlColor(sw, [1.0, 1.5, 2.0])};">うねり${f1(sw)}</span><span style="color:#5b6b85;">／</span>` +
        `<span style="color:${lvlColor(ww, [0.5, 1.0, 1.5])};">風浪${f1(ww)}</span></div>` : "";
    const r48 = (ex.rain48 || 0) + sum(wh.precipitation.slice(0, 6).map((x) => x || 0));
    const [rainTxt, rainC] = r48 >= 30 ? ["濁り注意", "#d62828"] : r48 >= 10 ? ["やや濁りあり", "#e07800"] : ["濁りの心配少なめ", "#1f9d55"];
    let rainHtml = `<tr><td style="padding:2px 14px 0;color:#3d4d66;font-size:12px;">💧 前日からの雨量 ${f0(r48)}mm　<span style="color:${rainC};font-weight:bold;">${rainTxt}</span></td></tr>`;
    const [[cw, ci, cc], creason] = surfCrowd(sp, w, m, day);
    const tip = cw === "多い" || cw === "やや多い" ? '<div style="color:#6b7a90;font-size:11px;padding-left:2px;">→ 朝（日の出〜10時ごろ）は特に混みそう</div>' : "";
    if (sp.harbor) rainHtml += '<tr><td style="padding:3px 14px 0;color:#3d4d66;font-size:12px;">⚓ 港内なのでサーファーとは被りません</td></tr>';
    else rainHtml += `<tr><td style="padding:3px 14px 0;color:#3d4d66;font-size:12px;">${ci} サーファー予想 <span style="color:${cc};font-weight:bold;">${cw}</span>` +
      `<span style="color:#6b7a90;font-size:11px;white-space:nowrap;">（${creason}）</span>${tip}</td></tr>`;
    const srMin = srH * 60 + +sr.slice(3), ssMin = ssH * 60 + +ss.slice(3);
    const bis = biHourly(lv, wh.wind_speed_10m, mh.wave_height, srMin, ssMin, tname, wh.wind_direction_10m, !!sp.harbor, sp.sea);
    let tot = 0, cnt = 0;
    for (let h = Math.max(srH - 1, 0); h < Math.min(ssH + 2, 24); h++) { tot += bis[h]; cnt++; }
    const biDay = r1(tot / cnt);
    let best = 0;
    for (let h = 1; h < 23; h++) if (bis[h] + bis[h + 1] > bis[best] + bis[best + 1]) best = h;
    const bestTxt = `${String(best).padStart(2, "0")}:00〜${String(best + 2).padStart(2, "0")}:00`;

    const pill = (k, t, v) => {
      const c = k === "満潮" ? "#e0464b" : "#2b7fd6";
      return `<td width="50%" bgcolor="${c}" style="background:${c};color:#ffffff;font-size:12px;font-weight:bold;text-align:center;padding:4px 2px;border-radius:12px;">${k} ${t}（${Math.round(v * 100)}cm）</td>`;
    };
    let extHtml;
    if (ext.length) {
      let rows = "";
      for (let i = 0; i < ext.length; i += 2) {
        const pair = ext.slice(i, i + 2);
        rows += "<tr>" + pair.map((e) => pill(...e)).join("") + (pair.length === 1 ? '<td width="50%"></td>' : "") + "</tr>";
      }
      extHtml = `<table width="100%" cellpadding="0" cellspacing="4">${rows}</table>`;
    } else extHtml = '<span style="color:#5b6b85;font-size:12px;">データなし</span>';

    const row = (label, cells, bg) => `<tr bgcolor="${bg}" style="background:${bg};"><td class="l" bgcolor="#dfe8f4" nowrap>${label}</td>${cells}</tr>`;
    const td = (x) => (x ? `style="${x}"` : "");
    let cT = "", cW = "", cTmp = "", cP = "", cD = "", cS = "", cV = "", cPer = "", cB = "";
    for (const h of HOURS) {
      const [icon] = wx(wh.weather_code[h]);
      const [dn, ar] = wdir(wh.wind_direction_10m[h]);
      const ws = wh.wind_speed_10m[h], wv = mh.wave_height[h], wp = mh.wave_period[h], pr = wh.precipitation[h] || 0;
      const b3 = r1(sum(bis.slice(h, h + 3)) / 3);
      cB += `<td ${td("font-weight:bold;color:" + biColor(b3) + ";")}><span style="font-size:15px;">${tsureLevel(b3)[0]}</span><br>${f1(b3)}</td>`;
      cT += `<td ${td("font-weight:bold;")}>${h}時</td>`;
      cW += `<td ${td("font-size:18px;")}>${icon}</td>`;
      cTmp += `<td>${f0(wh.temperature_2m[h])}°</td>`;
      cP += `<td ${td("color:" + (pr >= 0.5 ? "#2f7fd8" : "inherit") + ";")}>${f0(pr)}</td>`;
      cD += `<td><span style="font-size:16px;">${ar}</span><br><span style="font-size:10px;">${dn}</span></td>`;
      cS += `<td ${td("font-weight:bold;color:" + windColor(ws) + ";")}>${f1(ws)}</td>`;
      cV += `<td ${td("font-weight:bold;color:" + (wv != null ? waveColor(wv) : "#1a2433") + ";")}>${wv == null ? "-" : f1(wv) + "m"}</td>`;
      cPer += `<td ${td("color:#5b6b85;")}>${wp == null ? "-" : f0(wp) + "s"}</td>`;
    }
    const card = `<tr><td style="padding:14px 12px 0;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #d5dfeb;border-radius:12px;overflow:hidden;">
 <tr><td bgcolor="#1b3b8c" style="background:#1b3b8c;padding:12px 14px;">
  <table width="100%" cellpadding="0" cellspacing="0"><tr>
   <td width="70" valign="middle">${biBadge(biDay, 18)}</td>
   <td valign="middle" style="color:#fff;font-size:18px;font-weight:bold;padding-left:10px;line-height:1.3;">${esc(sp.name)}<div style="font-size:11px;color:#a9bde6;font-weight:normal;white-space:nowrap;">📍 ${esc(sp.area)}</div></td>
  </tr>
  <tr><td colspan="2" style="padding-top:8px;color:#fff;font-size:12px;white-space:nowrap;">🌅 ${sr}　🌇 ${ss}　<span style="color:#f5d547;font-weight:bold;">🎣 狙い目 ${bestTxt}</span></td></tr></table>
 </td></tr>
 ${tsureStrip(biDay)}
 <tr><td style="padding:10px 12px 4px;">
  <table width="100%" cellpadding="0" cellspacing="0"><tr>
   <td width="33%" bgcolor="#f2f6fb" style="text-align:center;background:#f2f6fb;border-radius:8px;padding:8px 2px;">
     <div style="color:#5b6b85;font-size:10px;">波高</div>
     <div style="color:${waveColor(waves.length ? Math.max(...waves) : 0)};font-size:17px;font-weight:bold;">${f1(Math.min(...waves))}〜${f1(Math.max(...waves))}m</div>${waveSub}</td>
   <td width="4"></td>
   <td width="33%" bgcolor="#f2f6fb" style="text-align:center;background:#f2f6fb;border-radius:8px;padding:8px 2px;">
     <div style="color:#5b6b85;font-size:10px;">最大風速</div>
     <div style="color:${windColor(Math.max(...winds))};font-size:17px;font-weight:bold;">${f1(Math.max(...winds))}m/s</div></td>
   <td width="4"></td>
   <td width="33%" bgcolor="#f2f6fb" style="text-align:center;background:#f2f6fb;border-radius:8px;padding:8px 2px;">
     <div style="color:#5b6b85;font-size:10px;">水温</div>
     <div style="color:#1784c7;font-size:17px;font-weight:bold;">${f1(sstNow)}℃</div>${sstSub}</td>
  </tr></table>
 </td></tr>
 ${rainHtml}
 ${sst.length ? fishTempHtml(sstNow) : ""}
 <tr><td style="padding:8px 12px 2px;color:#0b2a5b;font-size:12px;font-weight:bold;">🌊 潮汐 <span style="color:#6b7a90;font-size:10px;font-weight:normal;">${tideSrc}</span></td></tr>
 <tr><td style="padding:0 12px;">${tideBars(lv, srH, ssH)}</td></tr>
 <tr><td style="padding:4px 8px 6px;">${extHtml}</td></tr>
 <tr><td style="padding:0 0 4px;">
  <table width="100%" cellpadding="5" cellspacing="1" bgcolor="#c5d3e6" style="table-layout:fixed;color:#1a2433;font-size:12px;text-align:center;">
   ${row("時刻", cT, "#e3edf9")}${row("天気", cW, "#f7faff")}${row("気温", cTmp, "#e8f0fa")}${row("雨量mm", cP, "#f7faff")}
   ${row("風向", cD, "#e8f0fa")}${row("風速m/s", cS, "#f7faff")}${row("波高", cV, "#e8f0fa")}${row("周期", cPer, "#f7faff")}${row("ツレルン", cB, "#fff6d6")}
  </table>
 </td></tr>
</table>
</td></tr>`;
    return { card, biDay, bestTxt };
  }

  /* 予報を作る。custom を渡すとその1か所、なければ茨城の4か所。onStep(文字) で進み具合を知らせる */
  async function buildForecast(day, custom, onStep) {
    const step = onStep || (() => {});
    let spots, eyebrow, title, office, pref, want, tideNote, harborNote, surfNote, jmaNote, spotNote = "";
    if (!custom) {
      spots = IBARAKI.map((s) => ({ ...s, sea: 90 }));
      eyebrow = "IBARAKI COAST FORECAST"; title = "茨城 海岸予報";
      office = "080000"; pref = "茨城県"; want = ["北部", "南部"];
      tideNote = "潮汐は気象庁の潮位表（推算値）で、各ポイントの最寄りの観測点（三浜海岸＝鹿島、大竹海岸＝大洗、久慈川河口＝日立、大津港＝小名浜）の値。";
      harborNote = "大津港は堤防で波が弱まるため、外海の波高から0.8m引いて減点";
      surfNote = "港（大津港）はサーファーと被らないため対象外。";
      jmaNote = "🗾気象庁の予報は茨城県の府県予報の文章そのまま（南部＝三浜海岸・大竹海岸、北部＝久慈川河口・大津港）。";
    } else {
      const c = custom, jm = c.jma;
      spots = [{
        name: c.name || "選んだ場所",
        area: (jm ? jm.pref + jm.city : `${c.lat}, ${c.lon}`) + (c.harbor ? "・港内" : ""),
        lat: c.lat, lon: c.lon, mlat: c.mlat, mlon: c.mlon, harbor: !!c.harbor,
        sea: c.sea != null ? c.sea : 90, tide: (c.tide || []).map((t) => [t.code, t.name]),
      }];
      eyebrow = "COAST FORECAST"; title = `${spots[0].name} の海況予報`;
      office = jm ? jm.office : null; pref = jm ? jm.pref : ""; want = jm ? [jm.name] : [];
      const t0 = (c.tide || [])[0];
      tideNote = t0 ? `潮汐は気象庁の潮位表（推算値）で、最寄りの観測点（${t0.name}・約${f0(t0.km)}km）の値。` : "";
      harborNote = "港内の場所は堤防で波が弱まるため、外海の波高から0.8m引いて減点";
      surfNote = "港内の場所はサーファーと被らないため対象外。人気の分からない場所は「ふつう」として計算。";
      jmaNote = jm ? `🗾気象庁の予報は${pref}${want[0]}の府県予報の文章そのまま。` : "";
      const seaTxt = c.sea != null ? `${DIRS[Math.round(c.sea / 22.5) % 16]}向き` : "不明（東向きとして計算）";
      spotNote = `📍この場所：${c.lat}, ${c.lon}。海の向き（${seaTxt}）は地図から自動で推定し、海から吹く風の減点に使用。` +
        (c.mkm ? `波・水温は沖へ約${c.mkm}kmの地点の予報。` : "波・水温はその地点の予報。") + "<br>";
    }
    const [y, mo, dd] = day.split("-").map(Number);
    const wd = "日月火水木金土"[new Date(Date.UTC(y, mo - 1, dd)).getUTCDay()];
    const age = moonAge(day), tname = tideName(age);
    step("気象庁の予報を確認しています");
    const jfP = office ? jmaForecast(day, office) : Promise.resolve(null);
    step("天気・波のデータを集めています");
    const data = await Promise.all(spots.map((s) => fetchSpot(s.lat, s.lon, day, s.mlat, s.mlon)));
    const jf = await jfP;
    let warn = "";
    if (jf) {
      const groups = new Map();
      for (const n of want) {
        const al = jmaAlerts(jf.areas[n] || {});
        if (al.length) { const k = al.join("　"); groups.set(k, (groups.get(k) || []).concat(n)); }
      }
      for (const [k, ns] of groups) warn += `<div style="margin-top:3px;"><b>気象庁（${esc(pref)}${ns.join("・")}）</b>：${k}</div>`;
    }
    step("潮汐を計算しています");
    let cards = "", summary = "";
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i], [w, m] = data[i];
      if (!notNull(m.hourly.wave_height).length) throw new Error("この場所は波のデータが取れません");
      const { card, biDay, bestTxt } = await spotCard(sp, w, m, tname, day);
      cards += card;
      const al = alerts(w, m);
      if (al.length) warn += `<div style="margin-top:3px;"><b>${esc(sp.name)}</b>：${al.join("　")}</div>`;
      const mw = notNull(m.hourly.wave_height.slice(5, 18)), ws = w.hourly.wind_speed_10m.slice(5, 18);
      const am = w.hourly.wind_direction_10m[6];
      const sc = surfCrowd(sp, w, m, day)[0];
      summary += `<tr><td style="padding:7px 8px;color:#1a2433;font-size:13px;font-weight:bold;border-bottom:1px solid #e1e8f0;">${esc(sp.name)}<div style="font-size:10px;color:#b07d00;font-weight:bold;white-space:nowrap;">🎣 ${bestTxt}</div><div style="font-size:10px;font-weight:bold;white-space:nowrap;color:${sc[2]};">${sp.harbor ? "⚓ 港内" : "🏄 " + sc[0]}</div></td>` +
        `<td style="padding:7px 4px;text-align:center;border-bottom:1px solid #e1e8f0;"><span style="background:#f5d547;color:#000;font-weight:bold;font-size:13px;padding:2px 6px;border-radius:10px;white-space:nowrap;">${tsureLevel(biDay)[0]}${f1(biDay)}</span></td>` +
        `<td style="padding:7px 4px;text-align:center;font-size:18px;border-bottom:1px solid #e1e8f0;">${wx(w.hourly.weather_code[9])[0]}</td>` +
        `<td style="padding:7px 4px;text-align:center;color:${waveColor(Math.max(...mw))};font-weight:bold;font-size:12px;white-space:nowrap;border-bottom:1px solid #e1e8f0;">${f1(Math.min(...mw))}〜${f1(Math.max(...mw))}m</td>` +
        `<td style="padding:7px 4px;text-align:center;color:${windColor(Math.max(...ws))};font-weight:bold;font-size:12px;white-space:nowrap;border-bottom:1px solid #e1e8f0;">${wdir(am)[0]} ${f0(Math.min(...ws))}〜${f0(Math.max(...ws))}</td></tr>`;
    }
    const warnHtml = warn ? '<tr><td style="padding:12px 12px 0;"><table width="100%" cellpadding="0" cellspacing="0"><tr>' +
      '<td bgcolor="#fde8e8" style="background:#fde8e8;border:2px solid #d62828;border-radius:10px;padding:10px 12px;color:#9b1c1c;font-size:12px;line-height:1.5;">' +
      `<div style="font-size:14px;font-weight:bold;">⚠️ 注意</div>${warn}</td></tr></table></td></tr>` : "";
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    return `<table width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" class="fc" style="max-width:560px;margin:0 auto;background:#ffffff;">
 <tr><td bgcolor="#0b2a5b" style="background:#0b2a5b;padding:16px 14px;text-align:center;">
   <div style="color:#f5d547;font-size:11px;letter-spacing:3px;font-weight:bold;">${eyebrow}</div>
   <div style="color:#fff;font-size:21px;font-weight:bold;margin-top:4px;">${esc(title)}</div>
   <div style="display:inline-block;margin-top:8px;background:#1b56d6;color:#fff;font-size:14px;font-weight:bold;padding:5px 16px;border-radius:16px;">${mo}月${dd}日（${wd}）</div>
   <div style="display:inline-block;margin:8px 0 0 6px;background:#1b56d6;color:#fff;font-size:14px;font-weight:bold;padding:5px 12px;border-radius:16px;">${tname}</div>
   <div style="color:#c9d6f0;font-size:12px;margin-top:6px;">🌙 月齢 ${f1(age)}</div>
 </td></tr>
 ${warnHtml}
 ${jmaBox(jf, pref, want)}
 <tr><td style="padding:14px 12px 0;">
  <div style="color:#0b2a5b;font-size:13px;font-weight:bold;margin-bottom:6px;">⚡ 日中（5〜17時）のまとめ</div>
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #d5dfeb;border-radius:10px;border-collapse:separate;">
   <tr><td style="padding:6px 8px;color:#5b6b85;font-size:10px;">ポイント</td><td style="color:#5b6b85;font-size:10px;text-align:center;">ツレルン</td><td style="color:#5b6b85;font-size:10px;text-align:center;">天気</td>
       <td style="color:#5b6b85;font-size:10px;text-align:center;">波高</td><td style="color:#5b6b85;font-size:10px;text-align:center;">風(m/s)</td></tr>
   ${summary}
  </table>
 </td></tr>
 ${cards}
 <tr><td style="padding:16px 14px 20px;color:#6b7a90;font-size:10px;line-height:1.7;">
  風速の色：<span style="color:#c99a00;">■</span>4m/s〜 <span style="color:#e07800;">■</span>7m/s〜 <span style="color:#d62828;">■</span>10m/s〜
  波高の色：<span style="color:#2f7fd8;">■</span>〜0.6m <span style="color:#1f9d55;">■</span>0.6m〜 <span style="color:#e07800;">■</span>1.2m〜 <span style="color:#d62828;">■</span>2m〜<br>
  風向の矢印は風が吹いていく向き。${esc(tideNote)}潮位は潮位表基準面からの高さ。<br>
  ツレルン：潮の動き・潮回り・風・波・朝夕マズメから算出した独自の釣り期待度（0〜10）。波が1.2mを超えると大きく減点（2mで約4割、2.5m以上で2割）、海から吹く5m/s以上の風でも減点。${harborNote}（海の波高・うねりの数値は沖の予報値）。表の数値はその時刻から3時間の平均、見出しは日の出〜日の入り前後の平均。<br>
  うねり／風浪：その日一番波が高い時間の内訳。うねりは遠くから届くゆったりした波、風浪はその場の風でできた荒れた波。色はうねり <span style="color:#1f9d55;">■</span>〜1m <span style="color:#c99a00;">■</span>1m〜 <span style="color:#e07800;">■</span>1.5m〜 <span style="color:#d62828;">■</span>2m〜、風浪 <span style="color:#1f9d55;">■</span>〜0.5m <span style="color:#c99a00;">■</span>0.5m〜 <span style="color:#e07800;">■</span>1m〜 <span style="color:#d62828;">■</span>1.5m〜（風浪のほうが釣りにくいので厳しめ）。水温の前日比は前日平均との差。魚別の目安は水温による活性の目安で ◎適水温／△やや外れ／×活性低め（ヒラメ13〜20℃、マゴチ18〜26℃、シーバス12〜22℃、青物18〜24℃が適水温）。前日からの雨量は前々日0時〜当日6時の合計（10mm〜やや濁り、30mm〜濁り注意）。<br>
  🏄サーファー予想：朝5〜11時の波の高さ・うねりの周期・風向き（陸から海へ吹く風は波が整いサーファーが増える）に、休日かどうかとポイントの人気を掛け合わせた目安。平日は最大でも「やや多い」。${surfNote}実際の人出とは異なることがあります。<br>
  ⚠️注意は、雷・波2.5m以上・瞬間風速15m/s以上のとき、または気象庁の予報で波3m以上・「強く」吹く風（「やや強く」は除く）のときに表示。${esc(jmaNote)}<br>${spotNote}
  🤩7.5〜 爆釣モード！ 😆6〜 チャンス！ 😊4.5〜 いけるかも 🙂3〜 ぼちぼち 😴〜3 おやすみ…<br>
  データ：Open-Meteo（気象・波浪モデル）、気象庁（府県予報・潮位表）｜生成 ${stamp}
 </td></tr>
</table>`.replace(/>\s+</g, "><");
  }

  G.Forecast = { buildForecast, esc, DIRS, addDays };
})(window);
