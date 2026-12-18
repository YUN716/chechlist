-- 一個品項一列。done 是 0（未完成）或 1（已完成）。
-- submission_id 用來避免新增請求逾時後重試時重複寫入。
CREATE TABLE checklist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  submission_id TEXT UNIQUE
);

-- 預設品項只在首次套用這個 migration 時寫入。
-- 之後更新網站不會重新寫入這些品項，也不會重置進度。
INSERT INTO checklist_items (label) VALUES
  ('護照'),
  ('機票與住宿確認信'),
  ('旅遊保險'),
  ('換洗衣物'),
  ('內衣褲與襪子'),
  ('外套'),
  ('牙刷與牙膏'),
  ('常用藥品'),
  ('防曬用品'),
  ('手機充電線'),
  ('行動電源'),
  ('轉接頭');
