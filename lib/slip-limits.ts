// ขนาดรูปสลิปสูงสุด (ใช้ทั้งฝั่ง client และ server)
// Vercel จำกัด request body ของ function ที่ 4.5 MB — เผื่อที่ให้โครง JSON ที่ห่อรูป
export const MAX_SLIP_BASE64_LENGTH = 4_300_000

export const SLIP_TOO_LARGE_MESSAGE = "รูปใหญ่เกินไป ลองถ่ายใหม่หรือครอปให้เล็กลง"
