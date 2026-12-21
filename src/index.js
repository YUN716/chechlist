// 1. 共用回應設定。
// 清單資料不使用快取，封面圖片允許從 Visit Seoul 載入。
const headers = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src https://sto3788.visitseoul.net",
    "connect-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
};


const origin = "https://chechlist-public.dephine03131118.workers.dev";
const callback = origin + "/auth/callback";
const cookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

function cookies(request) {
  return new Map((request.headers.get("Cookie") || "").split(";").map(pair => {
    const index = pair.indexOf("=");
    return [pair.slice(0, index).trim(), pair.slice(index + 1)];
  }));
}

function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, "0")).join("");
}

async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function redirect(location, ...setCookies) {
  const responseHeaders = new Headers({ ...headers, Location: location, "Referrer-Policy": "no-referrer" });
  for (const value of setCookies) responseHeaders.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers: responseHeaders });
}

function login() {
  return new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Seoul Checklist</title><link rel="stylesheet" href="/style.css"><main><header class="cover"><h1>Seoul Checklist</h1></header>
    <form method="post" action="/auth/logout"><button type="submit">登出 GitHub</button></form><section><p>用自己的 GitHub 帳號登入，就能在不同裝置使用個人清單。</p><a href="/auth/login">使用 GitHub 登入</a></section></main></html>`,
    { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
}

async function authenticate(request, url, env, values) {
  if (url.pathname === "/auth/logout" && request.method === "POST") {
    if (request.headers.get("Origin") !== origin) return json({ error: "請從清單頁面操作。" }, 403);
    const session = values.get("__Host-checklist_session");
    if (session) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(session)).run();
    return redirect("/", cookie("__Host-checklist_session", "", 0));
  }
  if (request.method !== "GET") return json({ error: "不支援此操作。" }, 405);
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return json({ error: "GitHub 登入尚未設定。" }, 503);
  }
  if (url.pathname === "/auth/login") {
    const state = randomToken();
    const verifier = randomToken();
    const target = new URL("https://github.com/login/oauth/authorize");
    target.search = new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID, redirect_uri: callback,
      scope: "", state, code_challenge: await digest(verifier), code_challenge_method: "S256",
    }).toString();
    return redirect(target.href, cookie("__Host-checklist_oauth", state + "." + verifier, 600));
  }
  if (url.pathname !== "/auth/callback") return json({ error: "找不到頁面。" }, 404);

  const [state, verifier] = (values.get("__Host-checklist_oauth") || "").split(".");
  const code = url.searchParams.get("code");
  const clearOauth = cookie("__Host-checklist_oauth", "", 0);
  if (!code || !state || !verifier || url.searchParams.get("state") !== state) {
    return redirect("/", clearOauth);
  }
  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET,
      redirect_uri: callback, code, code_verifier: verifier,
    }),
  });
  const token = (await tokenResponse.json()).access_token;
  if (!tokenResponse.ok || !token) return redirect("/", clearOauth);
  const profile = await fetch("https://api.github.com/user", {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json",
      "User-Agent": "Seoul-Checklist" },
  });
  if (!profile.ok) return redirect("/", clearOauth);
  const { id } = await profile.json();
  if (!Number.isSafeInteger(id) || id < 1) return redirect("/", clearOauth);

  const session = randomToken();
  const now = Math.floor(Date.now() / 1000);
  const lifetime = 60 * 60 * 24 * 7;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (token_hash, owner, expires_at) VALUES (?, ?, ?)")
      .bind(await digest(session), String(id), now + lifetime),
  ]);
  return redirect("/", clearOauth, cookie("__Host-checklist_session", session, lifetime));
}

async function sessionOwner(env, values) {
  const token = values.get("__Host-checklist_session") || "";
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await env.DB.prepare("SELECT owner FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await digest(token), Math.floor(Date.now() / 1000)).first();
  return row?.owner ?? null;
}

function json(data, status = 200) {
  return Response.json(data, { status, headers });
}

// 2. Worker 入口。
// GET / 顯示首頁，/api/items 負責讀取、新增、勾選、刪除。
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.origin !== origin) return json({ error: "找不到頁面。" }, 404);
    const values = cookies(request);
    try {
      if (url.pathname.startsWith("/auth/")) return await authenticate(request, url, env, values);
      const owner = await sessionOwner(env, values);
      if (!owner) return url.pathname === "/" && request.method === "GET"
        ? login() : json({ error: "請先登入 GitHub。" }, 401);
      if (url.pathname === "/" && request.method === "GET") {
        return new Response(page.replace("<body>", `<body data-account="${owner}">`), {
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
        });
      }

      if (url.pathname !== "/api/items") {
        return json({ error: "找不到頁面。" }, 404);
      }

      if (request.method === "GET") {
        return await readItems(env.DB, owner);
      }

      if (!["POST", "PATCH", "DELETE"].includes(request.method)) {
        return json({ error: "不支援此操作。" }, 405);
      }

      // 只接受由本網站送出的 JSON 修改請求。
      if (
        request.headers.get("Origin") !== url.origin ||
        request.headers.get("Content-Type") !== "application/json"
      ) {
        return json({ error: "請從清單頁面操作。" }, 403);
      }

      const data = await readInput(request);
      if (!data) {
        return json({ error: "請求格式錯誤或內容太長。" }, 400);
      }

      if (request.method === "POST") {
        return await addItem(env.DB, owner, data);
      }

      if (request.method === "DELETE") {
        return await deleteItem(env.DB, owner, data);
      }

      return await setChecked(env.DB, owner, data);
    } catch (error) {
      console.error("Checklist request failed", error.name);
      return json({ error: "暫時無法連線到清單，請稍後再試。" }, 503);
    }
  },
};

// 3. 讀取 JSON，限制每次請求的內容大小。
async function readInput(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;

  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;

    bytes += value.byteLength;
    if (bytes > 2048) {
      await reader.cancel();
      return null;
    }

    text += decoder.decode(value, { stream: true });
  }

  try {
    const data = JSON.parse(text + decoder.decode());
    return data && typeof data === "object" && !Array.isArray(data)
      ? data
      : null;
  } catch {
    return null;
  }
}

// 4. 所有旅伴都讀取同一個 D1 資料表。
async function readItems(db, owner) {
  const { results } = await db
    .prepare("SELECT id, label, done FROM checklist_items WHERE owner = ? ORDER BY id")
    .bind(owner)
    .all();

  return json(results);
}

// 5. 新增品項。相同的請求 ID 重送時，不會多新增一筆。
async function addItem(db, owner, data) {
  const label = typeof data.label === "string" ? data.label.trim() : "";

  if (!label || label.length > 100) {
    return json({ error: "請輸入 1～100 字。" }, 400);
  }

  if (
    typeof data.submissionId !== "string" ||
    !/^[a-f0-9-]{36}$/.test(data.submissionId)
  ) {
    return json({ error: "新增請求格式有誤。" }, 400);
  }

  await db
    .prepare(
      "INSERT INTO checklist_items (owner, label, submission_id) VALUES (?, ?, ?) " +
      "ON CONFLICT(owner, submission_id) DO NOTHING",
    )
    .bind(owner, label, data.submissionId)
    .run();

  return json({ saved: true });
}

// 6. 儲存勾選狀態。true 代表完成，false 代表取消勾選。
async function setChecked(db, owner, data) {
  if (
    !Number.isSafeInteger(data.id) ||
    data.id < 1 ||
    typeof data.done !== "boolean"
  ) {
    return json({ error: "勾選資料格式有誤。" }, 400);
  }

  const result = await db
    .prepare("UPDATE checklist_items SET done = ? WHERE owner = ? AND id = ?")
    .bind(Number(data.done), owner, data.id)
    .run();

  if (!result.meta.changes) {
    return json({ error: "找不到這個品項。" }, 404);
  }

  return json({ saved: true });
}

// 7. 刪除指定品項。刪除後，其他旅伴同步時也會移除這一項。
async function deleteItem(db, owner, data) {
  if (!Number.isSafeInteger(data.id) || data.id < 1) {
    return json({ error: "品項編號有誤。" }, 400);
  }

  await db
    .prepare("DELETE FROM checklist_items WHERE owner = ? AND id = ?")
    .bind(owner, data.id)
    .run();

  return json({ saved: true });
}

// 8. 網頁骨架。標題、按鈕文字和欄位順序可以在這裡改。
const page = `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SEOUL Checklist</title>
  <link rel="stylesheet" href="/style.css">
  <script src="/app.js" defer></script>
</head>
<body>
  <main>
    <header class="cover">
      <h1>Seoul Checklist</h1>

      <button id="copy" type="button" aria-label="複製連結" title="複製連結">
        <svg viewBox="0 0 24 24" width="22" height="22"
             fill="none" stroke="currentColor" stroke-width="2"
             stroke-linecap="round" aria-hidden="true">
          <path d="M10 13a4 4 0 0 0 5.7.1l3.5-3.5a4 4 0 0 0-5.7-5.7l-2 2"/>
          <path d="M14 11a4 4 0 0 0-5.7-.1l-3.5 3.5a4 4 0 0 0 5.7 5.7l2-2"/>
        </svg>
      </button>
    </header>

    <section class="progress-panel" aria-labelledby="progress-label">
      <div class="progress-heading">
        <span id="progress-label">完成進度</span>
        <span id="percent">—</span>
      </div>
      <progress id="progress" max="100" aria-labelledby="progress-label"></progress>
    </section>

    <form id="add">
      <label for="label">新增品項</label>
      <div class="fields">
        <select id="category" aria-label="選擇分類">
          <option value="pre-trip">pre-trip</option>
          <option value="personal items">Personal Item</option>
          <option value="clothes">Clothes</option>
          <option value="daily">Daily Essentials</option>
          <option value="other">Other</option>
        </select>
        <input id="label" placeholder="例如：轉接頭" maxlength="80" required>
        <button type="submit">新增</button>
      </div>
    </form>

    <p id="status" role="status"></p>
    <div id="items" class="checklist-grid" aria-label="旅遊品項"></div>

    <button id="add-category" type="button" aria-label="新增分類區塊" title="新增分類區塊">＋</button>
  </main>
</body>
</html>`;