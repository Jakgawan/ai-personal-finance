-- =====================================================================
-- แจ้งเตือน 2 ทุ่ม (เฟส 1.5 งาน 6 ค) — สวิตช์ "ซ่อนยอดเงินในแจ้งเตือน"
-- รันเองใน Supabase SQL Editor (ไฟล์นี้รันซ้ำได้ ไม่พัง ไม่ลบข้อมูล)
-- ค่าเริ่มต้น false = แจ้งเตือนแสดงยอด "วันนี้ใช้ได้อีก"
-- ก่อนรัน: cron ยังส่งข้อความเดิม (ไม่มียอด) และหน้าตั้งค่าซ่อนสวิตช์นี้
--
-- Rollback (ถ้าต้องการย้อน):
--   alter table public.financial_profile drop column if exists hide_reminder_amount;
-- =====================================================================

alter table public.financial_profile
  add column if not exists hide_reminder_amount boolean not null default false;
