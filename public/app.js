// 1. 找到畫面上的欄位與分類設定
const intervalMs = 5000;
const shared = document.body.dataset.shared === "true";
const shareToken = shared ? location.hash.slice(1) : "";
let shareExpired = false;
const defaultCategories = [
  "pre-trip",
  "personal item",
  "clothes",
  "daily",
  "other",
];
const storageKey = `seoul_checklist_public_categories:${document.body.dataset.account}`;

const form = document.getElementById("add");
const categorySelect = document.getElementById("category");
const input = document.getElementById("label");
const list = document.getElementById("items");
const status = document.getElementById("status");
const progress = document.getElementById("progress");
const percent = document.getElementById("percent");
const addButton = form.querySelector("button");
const addCategoryBtn = document.getElementById("add-category");

let saving = false;
let generation = 0;
let pendingAdd;
let lastSnapshot;
let latestItems = [];

// 讀取本機儲存的自訂分類
function getSavedCategories() {
  if (shared) return [];
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function saveCustomCategory(name) {
  const current = getSavedCategories();
  if (!defaultCategories.includes(name) && !current.includes(name)) {
    current.push(name);
    localStorage.setItem(storageKey, JSON.stringify(current));
  }
}

// 取得所有分類（預設 + 自訂 + 資料庫現有項目裡的分類）
function getAllCategories(items = []) {
  const set = new Set([...defaultCategories, ...getSavedCategories()]);
  for (const item of items) {
    const { category } = parseItemLabel(item.label);
    set.add(category);
  }
  return Array.from(set);
}

// 同步更新上方「新增品項」的下拉選單
function syncCategorySelect(items = []) {
  if (!categorySelect) return;
  const previousValue = categorySelect.value;
  const categories = getAllCategories(items);

  categorySelect.replaceChildren(
    ...categories.map(cat => {
      const option = document.createElement("option");
      option.value = cat;
      option.textContent = cat;
      return option;
    }),
  );

  if (categories.includes(previousValue)) {
    categorySelect.value = previousValue;
  }
}

function inform(message, isError = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", isError);
}

// 解析「[分類] 品項名稱」的小工具
function parseItemLabel(rawLabel) {
  const match = rawLabel.match(/^\[(.+?)\]\s*(.+)$/);
  if (match) {
    return { category: match[1], text: match[2] };
  }
  return { category: "other", text: rawLabel };
}

// 2. 根據資料庫回傳的品項，更新進度條、下拉選單及各分類卡片區塊
function render(items) {
  latestItems = items;
  const allCategories = getAllCategories(items);
  const snapshot = JSON.stringify({ items, allCategories });
  if (snapshot === lastSnapshot) return;
  lastSnapshot = snapshot;

  syncCategorySelect(items);

  const completed = items.filter(item => item.done).length;
  const percentage = items.length
    ? Math.round((completed / items.length) * 100)
    : 0;

  progress.value = percentage;
  percent.textContent = percentage + "%";

  const focusedItem = document.activeElement?.dataset.itemId;

  // 先建立所有分類卡片（含預設與自訂空白分類）
  const groups = new Map(allCategories.map(cat => [cat, []]));

  for (const item of items) {
    const { category, text } = parseItemLabel(item.label);
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push({ ...item, displayText: text });
  }

  // 為每個分類建立獨立的卡片區塊
  const cards = Array.from(groups.entries()).map(([category, groupItems]) => {
    const card = document.createElement("section");
    card.className = "category-card";

    const heading = document.createElement("h2");
    heading.className = "category-title";
    heading.textContent = category;

    card.append(heading);

    if (groupItems.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-hint";
      empty.textContent = "✩";
      card.append(empty);
      return card;
    }

    const ul = document.createElement("ul");

    const rows = groupItems.map(item => {
      const row = document.createElement("li");
      const label = document.createElement("label");
      const checkbox = document.createElement("input");

      checkbox.type = "checkbox";
      checkbox.checked = Boolean(item.done);
      checkbox.dataset.itemId = String(item.id);

      checkbox.addEventListener("change", async () => {
        const wanted = checkbox.checked;
        const saved = await save("PATCH", { id: item.id, done: wanted });
        if (!saved) checkbox.checked = !wanted;
      });

      const text = document.createElement("span");
      text.textContent = item.displayText;
      label.append(checkbox, text);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "remove";
      remove.textContent = "刪除";
      remove.setAttribute("aria-label", "刪除 " + item.displayText);

      remove.addEventListener("click", () => {
        if (window.confirm("要刪除「" + item.displayText + "」嗎？")) {
          void save("DELETE", { id: item.id });
        }
      });

      row.append(label);
      if (!shared) row.append(remove);
      return row;
    });

    ul.append(...rows);
    card.append(ul);
    return card;
  });

  list.replaceChildren(...cards);

  if (focusedItem) {
    list
      .querySelector(`[data-item-id="${focusedItem}"]`)
      ?.focus({ preventScroll: true });
  }
}

// 3. 把讀取或修改請求送到後端 API。
async function request(method, data) {
  const options = { method, cache: "no-store" };

  if (data) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(data);
  }

  if (shared) {
    if (!/^[0-9a-f]{64}$/.test(shareToken)) {
      stopSharing();
      throw new Error("分享連結不完整。");
    }
    options.headers = { ...options.headers, Authorization: "Bearer " + shareToken };
  }
  const response = await fetch(shared ? "/api/shared/items" : "/api/items", options);
  if (shared && response.status === 401) stopSharing();
  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.error || "清單連線失敗。");
  }

  return result;
}

// 4. 從資料庫同步最新狀態。
function stopSharing() {
  shareExpired = true;
  form.hidden = true;
  list.replaceChildren();
  progress.value = 0;
  percent.textContent = "—";
  inform("分享連結無效或已撤銷，請向清單擁有者索取新連結。", true);
}

async function refresh() {
  if (saving || shareExpired) return;

  const attempt = ++generation;

  try {
    const items = await request("GET");
    if (attempt !== generation || saving) return;

    render(items);

    if (status.dataset.error === "sync") {
      inform("");
    }
  } catch {
    if (attempt === generation && !shareExpired) {
      inform("目前無法同步，稍後會再試。", true);
      status.dataset.error = "sync";
    }
  }
}

// 5. 共用儲存函式。
async function save(method, data) {
  if (saving || shareExpired) return false;

  saving = true;
  generation++;

  const controls = [
    categorySelect,
    input,
    addButton,
    ...list.querySelectorAll("input, button"),
  ];
  const focused = document.activeElement;

  for (const control of controls) {
    if (control) control.disabled = true;
  }

  inform("儲存中…");

  try {
    await request(method, data);

    lastSnapshot = undefined;
    inform(method === "DELETE" ? "已刪除" : "已儲存");
    return true;
  } catch (error) {
    if (!shareExpired) inform(error.message || "儲存未確認，請重試。", true);
    return false;
  } finally {
    saving = false;

    for (const control of controls) {
      if (control) control.disabled = false;
    }

    if (controls.includes(focused)) {
      focused.focus({ preventScroll: true });
    }

    void refresh();
  }
}

// 6. 新增品項。
form.addEventListener("submit", async event => {
  event.preventDefault();

  const rawText = input.value.trim();
  if (!rawText) {
    inform("請輸入品項名稱。", true);
    return;
  }

  const category = categorySelect ? categorySelect.value : "other";
  const fullLabel = `[${category}] ${rawText}`;

  if (!pendingAdd || pendingAdd.label !== fullLabel) {
    pendingAdd = {
      label: fullLabel,
      submissionId: crypto.randomUUID(),
    };
  }

  if (await save("POST", pendingAdd)) {
    input.value = "";
    pendingAdd = undefined;
  }
});

const copyShare = document.getElementById("copy");
const revokeShare = document.getElementById("revoke-share");
const shareOutput = document.getElementById("share-output");
const shareOutputLabel = document.getElementById("share-output-label");

async function changeShare(method) {
  copyShare.disabled = revokeShare.disabled = true;
  try {
    const response = await fetch("/api/share", {
      method,
      headers: { "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    if (method === "DELETE") {
      shareOutput.value = "";
      shareOutputLabel.hidden = true;
      inform("已撤銷分享連結。");
      return;
    }
    shareOutput.value = result.url;
    shareOutputLabel.hidden = false;
    try {
      await navigator.clipboard.writeText(result.url);
      inform("已複製分享連結。");
    } catch {
      shareOutput.focus();
      shareOutput.select();
      inform("請複製上方的分享連結。");
    }
  } catch (error) {
    inform(error.message || "處理分享連結時發生錯誤。", true);
  } finally {
    copyShare.disabled = revokeShare.disabled = false;
  }
}

copyShare?.addEventListener("click", () => {
  if (window.confirm("產生新連結後，之前傳出的分享連結會失效。要繼續嗎？")) {
    void changeShare("POST");
  }
});
revokeShare?.addEventListener("click", () => {
  if (window.confirm("撤銷後，對方就無法再從這個連結開啟清單。要撤銷嗎？")) {
    void changeShare("DELETE");
  }
});

// 8. 右下角「+」按鈕：新增分類區塊並同步加進下拉選單與主頁面
if (addCategoryBtn) {
  addCategoryBtn.addEventListener("click", () => {
    const rawName = window.prompt("請輸入新的分類區塊名稱（例如：shopping）：");
    if (!rawName) return;

    const name = rawName.trim().replace(/[\[\]]/g, ""); // 避免括號干擾解析格式
    if (!name) return;

    saveCustomCategory(name);
    lastSnapshot = undefined; // 強制重新渲染畫面與下拉選單
    render(latestItems);

    if (categorySelect) {
      categorySelect.value = name; // 自動幫你選好剛剛新建的分類
    }
  });
}

// 9. 初始化下拉選單，並定期同步清單
syncCategorySelect();
void refresh();

setInterval(() => {
  if (!document.hidden) void refresh();
}, intervalMs);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refresh();
});
