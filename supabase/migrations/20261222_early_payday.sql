-- เงินเดือนออกก่อนวันที่ตั้งไว้: เก็บคำตอบของผู้ใช้ใน financial_profile (RLS มีอยู่แล้วที่ตารางนี้)
-- early_payday + early_payday_for = คู่ที่ใช้อยู่ (วันที่เงินเข้าจริง, วันที่ตั้งไว้ของรอบนั้น) เขียนเฉพาะตอนตอบ "ใช่"
-- early_payday_asked_for = วันที่ของรายรับที่ตอบคำถามไปแล้วล่าสุด (เขียนทั้งตอบ "ใช่" และ "ไม่ใช่")
alter table public.financial_profile
  add column if not exists early_payday date,
  add column if not exists early_payday_for date,
  add column if not exists early_payday_asked_for date;

-- rollback:
-- alter table public.financial_profile
--   drop column if exists early_payday,
--   drop column if exists early_payday_for,
--   drop column if exists early_payday_asked_for;
