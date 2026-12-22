-- =====================================================================
-- no_spend_days (เฟส 1.5 งาน 6 ข) — ปุ่ม "วันนี้ไม่ได้ใช้เงิน"
-- รันเองใน Supabase SQL Editor (ไฟล์นี้รันซ้ำได้ ไม่พัง)
-- ต้องรันก่อน deploy โค้ดขึ้น Production: cron เตือน 2 ทุ่มอ่านตารางนี้
--
-- Rollback (ถ้าต้องการย้อน): รันคำสั่ง create or replace view ใน
-- 20261014_opening_balances.sql อีกรอบก่อน แล้วค่อย
--   drop table if exists public.no_spend_days;
-- =====================================================================

-- 1) ตาราง no_spend_days: 1 แถวต่อผู้ใช้ต่อวัน (day = วันที่ตามเวลาไทย)
create table if not exists public.no_spend_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),
  unique (user_id, day)
);

-- 2) RLS: ผู้ใช้เห็นและเขียนได้เฉพาะแถวของตัวเอง
alter table public.no_spend_days enable row level security;

drop policy if exists "no_spend_days_own" on public.no_spend_days;
create policy "no_spend_days_own" on public.no_spend_days
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3) view analytics.user_activation: นับวันไม่ใช้เงินใน active_days_first_7 / is_active เท่านั้น
--    (คอลัมน์/ชื่อ/ลำดับเดิมทั้งหมด)
--    security_invoker = true: view ทำงานด้วยสิทธิ์ของผู้เรียก ไม่ใช่เจ้าของ view
--    ห้ามเพิ่ม "analytics" ใน Exposed schemas
create or replace view analytics.user_activation with (security_invoker = true) as
with tx as (
  -- รายการที่ผู้ใช้จดเอง (ไม่นับรายการที่ระบบสร้างจาก recurring)
  -- "is distinct from" ทำให้ note ที่เป็น null นับเป็นรายการปกติ
  select
    t.user_id,
    t.created_at,
    (t.created_at at time zone 'Asia/Bangkok')::date as tx_date_th  -- วันที่ตามเวลาไทย
  from public.transactions t
  where t.note is distinct from 'สร้างอัตโนมัติจากรายการซ้ำ'
),
-- วันที่จด (ใช้นับจำนวนวันเท่านั้น): วันที่มีรายการ + วันที่กด "วันนี้ไม่ได้ใช้เงิน"
-- ไม่กระทบ total_tx / first_tx_at / hours_to_first_tx
days as (
  select user_id, tx_date_th from tx
  union all
  select
    n.user_id,
    (n.created_at at time zone 'Asia/Bangkok')::date as tx_date_th
  from public.no_spend_days n
),
-- สรุปต่อผู้ใช้: รายการแรกและจำนวนรายการทั้งหมด
agg as (
  select
    user_id,
    min(created_at) as first_tx_created_at,
    count(*)        as total_tx
  from tx
  group by user_id
),
-- ยอดตั้งต้นครั้งแรกของผู้ใช้
ob as (
  select user_id, min(created_at) as first_opening_created_at
  from public.opening_balances
  group by user_id
)
select
  u.id    as user_id,
  u.email as email,
  -- เวลาสมัครเป็นเวลาไทย (timestamp ไม่มี timezone)
  (u.created_at at time zone 'Asia/Bangkok')                as signed_up_at,
  (u.created_at at time zone 'Asia/Bangkok')::date          as signup_date,
  -- เวลาที่บันทึกรายการแรก (เวลาไทย) เป็น null ถ้ายังไม่เคยจด
  (a.first_tx_created_at at time zone 'Asia/Bangkok')       as first_tx_at,
  -- ชั่วโมงจากสมัครถึงรายการแรก ทศนิยม 1 ตำแหน่ง
  round(extract(epoch from (a.first_tx_created_at - u.created_at)) / 3600, 1) as hours_to_first_tx,
  -- จำนวนวัน (ไม่ซ้ำ) ที่จดรายการ ภายใน 7 วันแรก นับวันสมัครเป็นวันที่ 1
  coalesce((
    select count(distinct x.tx_date_th)
    from days x
    where x.user_id = u.id
      and x.tx_date_th between (u.created_at at time zone 'Asia/Bangkok')::date
                           and (u.created_at at time zone 'Asia/Bangkok')::date + 6
  ), 0)::int as active_days_first_7,
  -- active = จดอย่างน้อย 3 วันใน 7 วันแรก
  coalesce((
    select count(distinct x.tx_date_th)
    from days x
    where x.user_id = u.id
      and x.tx_date_th between (u.created_at at time zone 'Asia/Bangkok')::date
                           and (u.created_at at time zone 'Asia/Bangkok')::date + 6
  ), 0) >= 3 as is_active,
  coalesce(a.total_tx, 0)::int as total_tx,
  -- คอลัมน์ใหม่ (ต่อท้าย)
  (ob.first_opening_created_at at time zone 'Asia/Bangkok') as opening_set_at,
  round(extract(epoch from (ob.first_opening_created_at - u.created_at)) / 60, 1) as minutes_to_opening
from auth.users u
left join agg a on a.user_id = u.id   -- left join: ผู้ใช้ที่ไม่มีรายการก็ยังขึ้น
left join ob on ob.user_id = u.id;

-- กัน view ถูกเปิดสิทธิ์โดยอัตโนมัติ: ถอนสิทธิ์ทุกตารางใน schema นี้อีกรอบ
revoke all on all tables in schema analytics from public, anon, authenticated;
