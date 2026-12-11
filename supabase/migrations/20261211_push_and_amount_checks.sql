-- 2026-12-11: เพิ่ม CHECK constraint กันข้อมูลผิดรูปแบบ (รันเองใน Supabase SQL editor)
--   (a) push_subscriptions.endpoint ต้องขึ้นต้นด้วย https:// (กัน endpoint แปลกปลอม)
--   (b) transactions.amount ต้องมากกว่า 0 (กันยอดติดลบ/ศูนย์ที่ทำให้ตัวเลขหน้าแรกเพี้ยน)
-- ใช้ NOT VALID ก่อน: บังคับใช้กับแถวที่เพิ่ม/แก้ใหม่ทันที โดยไม่ล็อกตารางนานและไม่พังเพราะข้อมูลเก่า
-- สคริปต์รันซ้ำได้ (drop constraint if exists ก่อนเสมอ)
--
-- คำเตือน: Supabase SQL editor อาจรันทั้งไฟล์เป็น transaction เดียว ถ้า VALIDATE ล้มเหลว
-- ทั้งสคริปต์จะ rollback (constraint ที่เพิ่งเพิ่มหายด้วย) — จึงให้รัน pre-check ด้านล่างก่อน
-- และรันไฟล์นี้ก็ต่อเมื่อทุก pre-check ได้ 0:
--   select count(*) from public.push_subscriptions where endpoint not like 'https://%';
--   select count(*) from public.transactions where amount <= 0;
--   select count(*) from public.recurring_transactions where amount <= 0;

-- ===== (a) push_subscriptions =====
alter table public.push_subscriptions drop constraint if exists push_subscriptions_endpoint_https;
alter table public.push_subscriptions
  add constraint push_subscriptions_endpoint_https check (endpoint like 'https://%') not valid;

-- ก่อนรัน validate ด้านล่าง ให้รันคำสั่งนี้ก่อน ต้องได้ 0:
--   select count(*) from public.push_subscriptions where endpoint not like 'https://%';
-- ถ้าไม่ใช่ 0 validate จะ error และอาจ rollback ทั้งสคริปต์ — ลบ/แก้แถวนั้นก่อนแล้วค่อยรันใหม่
alter table public.push_subscriptions validate constraint push_subscriptions_endpoint_https;

-- ===== (b) transactions =====
alter table public.transactions drop constraint if exists transactions_amount_positive;
alter table public.transactions
  add constraint transactions_amount_positive check (amount > 0) not valid;

-- ก่อน validate ให้รันคำสั่งนี้ก่อน ต้องได้ 0:
--   select count(*) from public.transactions where amount <= 0;
-- และเช็คตาราง recurring ด้วย (ต้องได้ 0 เช่นกัน เพราะตอนสร้างรายการอัตโนมัติจะคัดลอก amount จากตารางนี้
-- ไป insert ใน transactions ถ้ามี amount <= 0 การ insert จะถูก constraint ปฏิเสธ):
--   select count(*) from public.recurring_transactions where amount <= 0;
-- เมื่อยืนยันว่าได้ 0 แล้วค่อยเอา comment ของบรรทัดล่างออกแล้วรัน:
-- alter table public.transactions validate constraint transactions_amount_positive;
