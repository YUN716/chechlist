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

function json(data, status = 200) {
  return Response.json(data, { status, headers });
}

// 2. Worker 入口。
// GET / 顯示首頁，/api/items 負責讀取、新增、勾選、刪除。
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") {
      return new Response(page, {
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (url.pathname !== "/api/items") {
      return json({ error: "找不到頁面。" }, 404);
    }

    try {
      if (request.method === "GET") {
        return await readItems(env.DB);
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
        return await addItem(env.DB, data);
      }

      if (request.method === "DELETE") {
        return await deleteItem(env.DB, data);
      }

      return await setChecked(env.DB, data);
    } catch (error) {
      console.error("Checklist database error", error.message);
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
async function readItems(db) {
  const { results } = await db
    .prepare("SELECT id, label, done FROM checklist_items ORDER BY id")
    .all();

  return json(results);
}

// 5. 新增品項。相同的請求 ID 重送時，不會多新增一筆。
async function addItem(db, data) {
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
      "INSERT INTO checklist_items (label, submission_id) VALUES (?, ?) " +
      "ON CONFLICT(submission_id) DO NOTHING",
    )
    .bind(label, data.submissionId)
    .run();

  return json({ saved: true });
}

// 6. 儲存勾選狀態。true 代表完成，false 代表取消勾選。
async function setChecked(db, data) {
  if (
    !Number.isSafeInteger(data.id) ||
    data.id < 1 ||
    typeof data.done !== "boolean"
  ) {
    return json({ error: "勾選資料格式有誤。" }, 400);
  }

  const result = await db
    .prepare("UPDATE checklist_items SET done = ? WHERE id = ?")
    .bind(Number(data.done), data.id)
    .run();

  if (!result.meta.changes) {
    return json({ error: "找不到這個品項。" }, 404);
  }

  return json({ saved: true });
}

// 7. 刪除指定品項。刪除後，其他旅伴同步時也會移除這一項。
async function deleteItem(db, data) {
  if (!Number.isSafeInteger(data.id) || data.id < 1) {
    return json({ error: "品項編號有誤。" }, 400);
  }

  await db
    .prepare("DELETE FROM checklist_items WHERE id = ?")
    .bind(data.id)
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