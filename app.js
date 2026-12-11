/* 画面の操作：場所（茨城4か所・登録した場所・現在地・地図・座標）と日付を選んで予報を表示する */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = Forecast.esc;
  const KEY_SPOTS = "cf.spots", KEY_SEL = "cf.sel";

  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 保存できない端末 */ } };

  let spots = load(KEY_SPOTS, []);
  let sel = load(KEY_SEL, { kind: "ibaraki" }); // {kind:"ibaraki"} | {kind:"spot", spot:{…}}
  let dayIdx = 0;
  let pending = null; // 調べたばかりで、まだ表示していない場所
  let runId = 0;

  function todayIso() {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
  }
  function toast(t) {
    const el = $("toast"); el.textContent = t; el.style.display = "block";
    clearTimeout(toast.t); toast.t = setTimeout(() => (el.style.display = "none"), 2200);
  }
  function showErr(t) { const e = $("err"); e.textContent = t; e.style.display = t ? "block" : "none"; }

  // ---- 場所の札 ----
  function renderPlaces() {
    const box = $("places");
    const cur = sel.kind === "ibaraki" ? "__ibaraki" : sel.spot && sel.spot.name;
    let h = `<button type="button" class="chip" data-k="__ibaraki" aria-pressed="${cur === "__ibaraki"}">🌊 茨城 いつもの4か所</button>`;
    spots.forEach((s, i) => {
      h += `<button type="button" class="chip saved" data-i="${i}" aria-pressed="${cur === s.name && sel.saved !== false}">${s.harbor ? "⚓" : "📍"} ${esc(s.name)}<span class="x" aria-hidden="true">✕</span></button>`;
    });
    if (sel.kind === "spot" && sel.saved === false)
      h += `<button type="button" class="chip" aria-pressed="true" data-k="__once">${sel.spot.harbor ? "⚓" : "📍"} ${esc(sel.spot.name)}（今回だけ）</button>`;
    box.innerHTML = h;
    $("editBtn").hidden = !spots.length;
    if (!spots.length) { $("placePanel").classList.remove("editing"); $("editBtn").textContent = "登録を整理"; }
  }
  $("places").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    if (b.dataset.k === "__ibaraki") { select({ kind: "ibaraki" }); return; }
    if (b.dataset.i != null) {
      const s = spots[+b.dataset.i];
      if ($("placePanel").classList.contains("editing")) {
        if (confirm(`「${s.name}」を登録から消しますか？`)) {
          spots.splice(+b.dataset.i, 1); store(KEY_SPOTS, spots);
          if (sel.kind === "spot" && sel.spot.name === s.name && sel.saved !== false) sel = { kind: "ibaraki" }, store(KEY_SEL, sel);
          renderPlaces();
        }
        return;
      }
      select({ kind: "spot", spot: s, saved: true });
    }
  });
  $("editBtn").addEventListener("click", () => {
    const p = $("placePanel"); p.classList.toggle("editing");
    $("editBtn").textContent = p.classList.contains("editing") ? "終わる" : "登録を整理";
    if (p.classList.contains("editing")) toast("消したい場所をタップしてください");
  });

  function select(s) {
    sel = s; store(KEY_SEL, sel);
    closeTools(); renderPlaces(); run();
  }

  // ---- 日付の札 ----
  function renderDays() {
    const t = todayIso(), names = ["今日", "明日", "明後日", "3日後", "4日後", "5日後", "6日後"];
    let h = "";
    for (let i = 0; i < 7; i++) {
      const d = Forecast.addDays(t, i), [y, m, dd] = d.split("-").map(Number);
      const wd = "日月火水木金土"[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()];
      h += `<button type="button" class="chip day" data-i="${i}" aria-pressed="${i === dayIdx}">${names[i]}<small>${m}/${dd}(${wd})</small></button>`;
    }
    $("days").innerHTML = h;
  }
  $("days").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    dayIdx = +b.dataset.i; renderDays(); run();
  });

  // ---- 予報を作る ----
  async function run() {
    const id = ++runId;
    showErr("");
    $("out").innerHTML = "";
    $("status").style.display = "block";
    const day = Forecast.addDays(todayIso(), dayIdx);
    try {
      const html = await Forecast.buildForecast(day, sel.kind === "spot" ? sel.spot : null, (t) => { if (id === runId) $("statusTxt").textContent = t; });
      if (id !== runId) return;
      $("out").innerHTML = html;
    } catch (e) {
      if (id !== runId) return;
      showErr(navigator.onLine === false ? "インターネットにつながっていません。電波のよい所でもう一度お試しください。"
        : `予報を作れませんでした（${e.message}）。少し時間をおいて「更新」を押してください。`);
    } finally {
      if (id === runId) $("status").style.display = "none";
    }
  }
  $("reload").addEventListener("click", () => { renderDays(); run(); });

  // ---- 新しい場所：現在地・地図・座標 ----
  function closeTools() {
    $("map").style.display = "none"; $("mapNote").style.display = "none";
    $("paste").style.display = "none"; $("found").style.display = "none";
  }
  async function lookup(lat, lon) {
    $("found").style.display = "none";
    showErr("");
    $("status").style.display = "block";
    $("statusTxt").textContent = "場所を調べています";
    try {
      const s = await Lookup.resolve(lat, lon, (t) => ($("statusTxt").textContent = t));
      if (!s.ok) { showErr("この場所は波・水温のデータが取れないため、予報を作れません。海岸や港の位置を選んでください。"); return; }
      pending = s;
      const t0 = s.tide[0];
      $("foundDl").innerHTML =
        `<dt>場所</dt><dd>${esc(s.place)}</dd>` +
        `<dt>海の向き</dt><dd>${esc(s.seaTxt)}</dd>` +
        `<dt>潮汐</dt><dd>気象庁 ${esc(t0.name)}（約${Math.round(t0.km)}km）</dd>` +
        `<dt>波・水温</dt><dd>${s.mkm ? `沖へ約${s.mkm}kmの地点` : "その地点"}の予報</dd>` +
        `<dt>気象庁</dt><dd>${s.jma ? esc(s.jma.pref + s.jma.name) + "の予報" : "対象外"}</dd>`;
      $("spotName").value = s.suggest;
      setKind(false);
      $("found").style.display = "block";
      $("found").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e) {
      showErr(`場所を調べられませんでした（${e.message}）。`);
    } finally {
      $("status").style.display = "none";
    }
  }
  function setKind(harbor) {
    $("kindHarbor").setAttribute("aria-pressed", harbor); $("kindBeach").setAttribute("aria-pressed", !harbor);
  }
  $("kindHarbor").addEventListener("click", () => setKind(true));
  $("kindBeach").addEventListener("click", () => setKind(false));
  function pendingSpot() {
    const name = $("spotName").value.trim() || pending.suggest;
    return { ...pending, name, harbor: $("kindHarbor").getAttribute("aria-pressed") === "true" };
  }
  $("saveGo").addEventListener("click", () => {
    if (!pending) return;
    const s = pendingSpot();
    spots = spots.filter((x) => x.name !== s.name).concat(s); store(KEY_SPOTS, spots);
    toast(`「${s.name}」を登録しました`);
    pending = null; select({ kind: "spot", spot: s, saved: true });
  });
  $("onceGo").addEventListener("click", () => {
    if (!pending) return;
    const s = pendingSpot(); pending = null;
    select({ kind: "spot", spot: s, saved: false });
  });

  $("gpsBtn").addEventListener("click", () => {
    closeTools();
    if (!navigator.geolocation) { showErr("この端末では現在地を使えません。地図か座標で選んでください。"); return; }
    $("status").style.display = "block"; $("statusTxt").textContent = "現在地を取得しています";
    navigator.geolocation.getCurrentPosition(
      (p) => lookup(+p.coords.latitude.toFixed(5), +p.coords.longitude.toFixed(5)),
      (er) => {
        $("status").style.display = "none";
        showErr(er.code === 1 ? "位置情報の利用が許可されていません。ブラウザの設定で、このサイトの位置情報を「許可」にしてください。"
          : "現在地を取得できませんでした。地図か座標で選んでください。");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });

  $("pasteBtn").addEventListener("click", async () => {
    const show = $("paste").style.display !== "flex";
    closeTools();
    if (!show) return;
    $("paste").style.display = "flex";
    try { const t = await navigator.clipboard.readText(); if (/\d+\.\d+/.test(t) && t.length < 400) $("pasteIn").value = t; } catch (e) { /* 読めなくてもよい */ }
    $("pasteIn").focus();
  });
  function goPaste() {
    try { const [la, lo] = Lookup.parseLocation($("pasteIn").value); $("paste").style.display = "none"; lookup(la, lo); }
    catch (e) { showErr(e.message); }
  }
  $("pasteGo").addEventListener("click", goPaste);
  $("pasteIn").addEventListener("keydown", (e) => { if (e.key === "Enter") goPaste(); });

  // 地図（国土地理院の淡色地図）。ライブラリは使うときだけ読み込む
  let map = null, marker = null;
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    return new Promise((ok, ng) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
      s.onload = ok; s.onerror = () => ng(new Error("地図を読み込めませんでした"));
      document.head.appendChild(s);
    });
  }
  $("mapBtn").addEventListener("click", async () => {
    const show = $("map").style.display !== "block";
    closeTools();
    if (!show) return;
    $("map").style.display = "block"; $("mapNote").style.display = "block";
    try { await loadLeaflet(); } catch (e) { showErr(e.message); return; }
    if (!map) {
      const c = sel.kind === "spot" ? [sel.spot.lat, sel.spot.lon] : [36.3, 140.6];
      map = L.map("map", { zoomControl: true }).setView(c, sel.kind === "spot" ? 12 : 9);
      L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png", {
        maxZoom: 18, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>',
      }).addTo(map);
      map.on("click", (e) => {
        const la = +e.latlng.lat.toFixed(5), lo = +e.latlng.lng.toFixed(5);
        if (marker) marker.setLatLng(e.latlng); else marker = L.circleMarker(e.latlng, { radius: 9, color: "#0b2a5b", fillColor: "#f5d547", fillOpacity: 1, weight: 3 }).addTo(map);
        lookup(la, lo);
      });
    }
    setTimeout(() => map.invalidateSize(), 50);
  });

  // ---- 起動 ----
  renderPlaces(); renderDays(); run();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  // 日付が変わってから開き直したとき
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && renderDays.last && renderDays.last !== todayIso()) { renderDays(); run(); }
    renderDays.last = todayIso();
  });
  renderDays.last = todayIso();
})();
