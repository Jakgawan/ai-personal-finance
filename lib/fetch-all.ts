// Supabase คืนข้อมูลสูงสุด 1,000 แถวต่อคำขอ -> อ่านทีละหน้าจนครบ (ใช้กับข้อมูลที่ต้องรวมยอดเงินทุกแถว)

export const PAGE_SIZE = 1000
export const MAX_PAGES = 50

export type PageResult<T, E> = { data: T[] | null; error: E | null }

export type RangeableQuery<T, E> = {
  range: (from: number, to: number) => PromiseLike<PageResult<T, E>>
}

export type FetchAllResult<T, E> =
  | { data: T[]; error: null }
  | { data: null; error: E | { message: string } }

// makeQuery ต้องสร้าง query ใหม่ทุกครั้ง และเรียงด้วยคีย์ที่ไม่ซ้ำ (เช่น ปิดท้ายด้วย order("id"))
// ไม่งั้นแถวอาจซ้ำ/หายระหว่างหน้า
export async function fetchAllRows<T, E>(makeQuery: () => RangeableQuery<T, E>): Promise<FetchAllResult<T, E>> {
  const rows: T[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE
    const { data, error } = await makeQuery().range(from, from + PAGE_SIZE - 1)
    // หน้าใดพลาด = ไม่คืนข้อมูลบางส่วน (ยอดเงินจากข้อมูลไม่ครบจะผิด)
    if (error) return { data: null, error }
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) return { data: rows, error: null }
  }
  return { data: null, error: { message: `fetchAllRows: more than ${MAX_PAGES} pages` } }
}
