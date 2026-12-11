/* 場所を調べる（Mac版 spot_lookup.py を JavaScript に移したもの）
   国土地理院の逆ジオコーダで陸か海かを見て「海の向き」を推定し、最寄りの潮位観測点・気象庁の予報区・波データのある点を求める */
(function (G) {
  "use strict";
  const DIRS = ["北", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東",
    "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西"];

  function parseLocation(text) {
    let t = String(text || "").trim();
    try { t = decodeURIComponent(t); } catch (e) { /* そのまま */ }
    if (/maps\.app\.goo\.gl|goo\.gl\/maps/.test(t) && !/-?\d+\.\d+\s*,\s*-?\d+\.\d+|!3d/.test(t))
      throw new Error("Googleマップの短縮リンクは読み取れません。地点を長押しして出る「36.31, 140.58」のような数字を貼り付けてください");
    const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
      /[?&](?:q|query|ll|center|destination)=(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/,
      /\/search\/(-?\d+\.\d+)\s*,\s*\+?(-?\d+\.\d+)/,
      /@(-?\d+\.\d+),(-?\d+\.\d+)/,
      /(-?\d{1,2}\.\d+)\s*[,、 ]\s*(-?\d{2,3}\.\d+)/];
    for (const p of pats) {
      const m = t.match(p);
      if (m) {
        const lat = +(+m[1]).toFixed(5), lon = +(+m[2]).toFixed(5);
        if (lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154) return [lat, lon];
        throw new Error("日本の範囲外の場所です");
      }
    }
    throw new Error("座標が見つかりませんでした。地点を長押しして出る「36.31, 140.58」のような数字を貼り付けてください");
  }

  async function muni(lat, lon) {
    try {
      const r = await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`);
      const j = await r.json();
      return j.results && j.results.muniCd ? [j.results.muniCd, j.results.lv01Nm || ""] : null;
    } catch (e) { return null; }
  }
  function move(lat, lon, bearing, km) {
    const b = (bearing * Math.PI) / 180;
    return [lat + (km / 111.32) * Math.cos(b), lon + (km / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.sin(b)];
  }
  function circMean(degs) {
    let x = 0, y = 0;
    for (const d of degs) { x += Math.sin((d * Math.PI) / 180); y += Math.cos((d * Math.PI) / 180); }
    return (((Math.atan2(x, y) * 180) / Math.PI) % 360 + 360) % 360;
  }
  async function ring(lat, lon, kms) {
    const pts = [];
    for (const km of kms) for (let i = 0; i < 16; i++) pts.push({ b: i * 22.5, km, p: move(lat, lon, i * 22.5, km) });
    const res = await Promise.all(pts.map((q) => muni(q.p[0], q.p[1])));
    return pts.map((q, i) => ({ ...q, r: res[i] }));
  }
  async function seaDirection(lat, lon) {
    let pts = await ring(lat, lon, [2, 5]);
    const sea = pts.filter((q) => !q.r).map((q) => q.b);
    let land = pts.filter((q) => q.r);
    if (sea.length && land.length) return [circMean(sea), land];
    if (!sea.length) return [null, land];
    pts = await ring(lat, lon, [15]); // 沖の点：陸を遠くまで探す
    land = pts.filter((q) => q.r);
    if (!land.length) return [null, []];
    return [(circMean(land.map((q) => q.b)) + 180) % 360, land];
  }
  function distKm(a, b, c, d) {
    const p = Math.PI / 180;
    const h = Math.sin(((c - a) * p) / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(((d - b) * p) / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(h));
  }
  function tideStations(lat, lon, n = 3) {
    return G.TIDE_STATIONS.map(([code, name, la, lo]) => ({ code, name, km: Math.round(distKm(lat, lon, la, lo) * 10) / 10 }))
      .sort((x, y) => x.km - y.km).slice(0, n);
  }
  let areaJson = null;
  async function jmaArea(muniCd) {
    if (!areaJson) areaJson = await (await fetch("https://www.jma.go.jp/bosai/common/const/area.json")).json();
    const a = areaJson;
    let c20 = a.class20s[muniCd + "00"];
    if (!c20) { // 政令市の区は市のコード（例：新潟市 1510000、横浜市北部 1410011）で探す
      const k = Object.keys(a.class20s).sort().find((k) => k.startsWith(muniCd.slice(0, 4) + "0"));
      c20 = k ? a.class20s[k] : null;
    }
    if (!c20) return null;
    const c10code = a.class15s[c20.parent].parent, c10 = a.class10s[c10code], office = a.offices[c10.parent];
    return { office: c10.parent, code: c10code, name: c10.name, pref: office.name, city: c20.name.replace(/(北部|南部|東部|西部|中部)$/, "") };
  }
  async function marinePoint(lat, lon, sea) {
    const cands = [[lat, lon, 0]];
    if (sea != null) for (const km of [2, 4, 7, 10, 15]) cands.push([...move(lat, lon, sea, km), km]);
    for (const [la, lo, km] of cands) {
      try {
        const j = await (await fetch(`https://marine-api.open-meteo.com/v1/marine?latitude=${la.toFixed(4)}&longitude=${lo.toFixed(4)}&hourly=wave_height&forecast_days=1`)).json();
        if (j.hourly && j.hourly.wave_height.some((v) => v != null)) return [+la.toFixed(4), +lo.toFixed(4), km];
      } catch (e) { /* 次の点へ */ }
    }
    return null;
  }

  /* 緯度経度から、予報に必要な情報をまとめて返す */
  async function resolve(lat, lon, onStep) {
    const step = onStep || (() => {});
    step("海の向きを調べています");
    const [sea, land] = await seaDirection(lat, lon);
    let here = await muni(lat, lon);
    if (!here && land.length) here = land.slice().sort((x, y) => x.km - y.km)[0].r; // 海の上の点は、近くの陸の市区町村
    step("気象庁の予報区を調べています");
    const jma = here ? await jmaArea(here[0]).catch(() => null) : null;
    step("波のデータがある地点を探しています");
    const mp = await marinePoint(lat, lon, sea);
    const spot = {
      lat, lon, sea: sea != null ? Math.round(sea) : null,
      mlat: mp ? mp[0] : null, mlon: mp ? mp[1] : null, mkm: mp ? mp[2] : null,
      tide: tideStations(lat, lon), jma, town: here ? here[1] : "",
    };
    spot.place = jma ? jma.pref + jma.city + spot.town : `${lat}, ${lon}`;
    spot.seaTxt = sea != null ? `${DIRS[Math.round(sea / 22.5) % 16]}向き` : "分かりませんでした（内陸・湖の可能性）";
    spot.ok = !!mp;
    spot.suggest = (jma ? jma.city : "") + spot.town || "新しい場所";
    return spot;
  }

  G.Lookup = { parseLocation, resolve };
})(window);
