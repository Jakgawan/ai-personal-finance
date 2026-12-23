import { describe, it, expect } from "vitest"
import { computeReminderSpendable, buildReminderMessage, reminderTxSince } from "./reminder-message"
import { calcSpendable, type Spendable, type Tx } from "./spendable"

// ตัวเลขคาดหวังคำนวณมือจากสเปก แล้วเทียบซ้ำกับ calcSpendable (สูตรเดียวกับหน้าแรก)
const TITLE = "อย่าลืมบันทึกรายจ่ายวันนี้"
const GENERIC = "วันนี้ยังไม่มีรายการ กดเพื่อบันทึกด่วน"
const ZERO = "ยังไม่มีเงินรอบนี้ · กดเพื่อบันทึกรายการ"
const ok = (x: string) => `วันนี้ใช้ได้อีก ฿${x} · กดเพื่อบันทึกรายจ่าย`
const overToday = (x: string) => `วันนี้ใช้เกินไป ฿${x} · กดเพื่อบันทึกรายจ่าย`
const over = (x: string) => `ใช้เกินไปแล้ว ฿${x} · กดเพื่อบันทึกรายจ่าย`

const TODAY = "2026-12-22" // เงินเข้าครั้งถัดไป 2027-01-01 → เหลือ 10 วันรวมวันนี้

type Input = Parameters<typeof computeReminderSpendable>[0]

const opening = (amount: number, opening_date = "2026-12-01", created_at = "2026-12-01T03:00:00Z") => ({
  id: `o-${created_at}`,
  amount,
  opening_date,
  created_at,
})

const exp = (date: string, amount: number | string, extra: Partial<Tx> = {}): Tx => ({
  date,
  type: "expense",
  amount,
  ...extra,
})

const monthly = (...days: number[]) => [{ schedule_type: "monthly_days", monthly_days: days }]

// รายจ่ายรวม 6,000
const EXPENSES: Tx[] = [exp("2026-12-05", 3000), exp("2026-12-10", 2500.5), exp("2026-12-21", 499.5)]

function input(over_: Partial<Input> = {}): Input {
  return {
    today: TODAY,
    openingRows: [opening(15000)],
    transactions: EXPENSES,
    incomeSources: monthly(1),
    payCycles: [],
    targetDate: null,
    envelopes: [],
    ...over_,
  }
}

function spendOf(over_: Partial<Input> = {}): Spendable {
  const s = computeReminderSpendable(input(over_))
  expect(s).not.toBeNull()
  return s as Spendable
}

const bodyOf = (over_: Partial<Input> = {}) => buildReminderMessage(spendOf(over_), false).body

describe("computeReminderSpendable", () => {
  it("matches calcSpendable for a realistic month", () => {
    const expected = calcSpendable({
      today: TODAY,
      opening: { amount: 15000, opening_date: "2026-12-01" },
      transactions: EXPENSES,
      nextIncomeDate: "2027-01-01",
    })
    const got = spendOf()
    expect(got).toEqual(expected)
    expect(got.availableToday).toBe(900)
  })

  it("returns null without opening rows", () => {
    expect(computeReminderSpendable(input({ openingRows: [] }))).toBeNull()
  })

  it("uses the opening row with the latest created_at, not array order", () => {
    const s = spendOf({
      openingRows: [
        opening(16000, "2026-12-01", "2026-12-03T00:00:00Z"),
        opening(99999, "2026-12-01", "2026-12-01T00:00:00Z"),
      ],
    })
    expect(s.availableToday).toBe(1000)
  })

  it("takes income_sources before pay_cycles", () => {
    const s = spendOf({ incomeSources: monthly(1), payCycles: [{ start_day: 27 }] })
    expect(s.nextIncomeDate).toBe("2027-01-01")
  })

  it("falls back to pay_cycles, then targetDate, then month end", () => {
    const c = spendOf({ incomeSources: [], payCycles: [{ start_day: 27 }] })
    expect(c.nextIncomeDate).toBe("2026-12-27")
    expect(c.availableToday).toBe(1800) // 9000 / 5
    const t = spendOf({ incomeSources: [], targetDate: "2026-12-25" })
    expect(t.availableToday).toBe(3000) // 9000 / 3
    const m = spendOf({ incomeSources: [] })
    expect(m.nextIncomeDate).toBe("2027-01-01")
  })

  it("reserves envelope money the same way calcSpendable does", () => {
    const envelopes = [{ id: "food", name: "ค่าอาหาร", amount: 2000 }]
    const transactions = [...EXPENSES, exp("2026-12-03", 500, { envelope_id: "food" })]
    const got = spendOf({ envelopes, transactions })
    expect(got).toEqual(
      calcSpendable({
        today: TODAY,
        opening: { amount: 15000, opening_date: "2026-12-01" },
        transactions,
        nextIncomeDate: "2027-01-01",
        envelopes,
        periodStart: "2026-12-01",
      })
    )
    expect(got.availableToday).toBe(700) // (15000 - 6500 - 1500) / 10
    expect(buildReminderMessage(got, false).body).toBe(ok("700"))
  })

  it("passes periodStart so envelope spending before the opening date still uses the envelope", () => {
    const s = spendOf({
      openingRows: [opening(9000, "2026-12-10")],
      envelopes: [{ id: "food", name: "ค่าอาหาร", amount: 2000 }],
      transactions: [
        exp("2026-11-28", 800, { envelope_id: "food" }), // รอบก่อน ไม่นับ
        exp("2026-12-05", 500, { envelope_id: "food" }), // รอบนี้ ก่อนตั้งยอด
      ],
    })
    expect(s.envelopeReserved).toBe(1500)
    expect(s.availableToday).toBe(750) // ถ้าไม่ส่ง periodStart จะได้ 900
  })

  it("starts the period on the 1st of the month when there is no recurring income", () => {
    const s = spendOf({
      incomeSources: [],
      targetDate: "2027-01-01",
      openingRows: [opening(9000, "2026-12-10")],
      envelopes: [{ id: "food", name: "ค่าอาหาร", amount: 2000 }],
      transactions: [exp("2026-12-05", 500, { envelope_id: "food" })],
    })
    expect(s.availableToday).toBe(750)
  })
})

describe("buildReminderMessage", () => {
  it("shows the exact amount for state ok", () => {
    expect(buildReminderMessage(spendOf(), false)).toEqual({ title: TITLE, body: ok("900") })
  })

  it("uses thousands separators and whole baht", () => {
    expect(bodyOf({ openingRows: [opening(45000)] })).toBe(ok("3,900"))
    expect(bodyOf({ openingRows: [opening(16003)] })).toBe(ok("1,000")) // 1000.3
    expect(bodyOf({ openingRows: [opening(18347)] })).toBe(ok("1,235")) // 1234.7
  })

  it("hides the amount when hideAmount is true, whatever the state", () => {
    const states = [
      spendOf(),
      spendOf({ openingRows: [opening(1000)] }),
      spendOf({ openingRows: [opening(6000)] }),
      spendOf({ openingRows: [opening(16000)], transactions: [...EXPENSES, exp(TODAY, 1500)] }),
    ]
    for (const s of states) {
      expect(buildReminderMessage(s, true)).toEqual({ title: TITLE, body: GENERIC })
    }
  })

  it("is generic without an opening balance", () => {
    const s = computeReminderSpendable(input({ openingRows: [] }))
    expect(buildReminderMessage(s, false)).toEqual({ title: TITLE, body: GENERIC })
    expect(buildReminderMessage(null, true)).toEqual({ title: TITLE, body: GENERIC })
  })

  it("reports a negative balance with decimals and separators", () => {
    const s = spendOf({ openingRows: [opening(1000)], transactions: [exp("2026-12-05", 2500.75)] })
    expect(s.state).toBe("negative")
    expect(buildReminderMessage(s, false)).toEqual({ title: TITLE, body: over("1,500.75") })
  })

  it("reports overspending today (state over) with overBy", () => {
    const s = spendOf({ openingRows: [opening(16000)], transactions: [...EXPENSES, exp(TODAY, 1500)] })
    expect(s.state).toBe("over")
    expect(buildReminderMessage(s, false)).toEqual({ title: TITLE, body: overToday("500") })
  })

  it("rounds a fractional overBy to whole baht when over today", () => {
    const s = spendOf({ openingRows: [opening(16000)], transactions: [...EXPENSES, exp(TODAY, 1033.33)] })
    expect(s.state).toBe("over")
    expect(s.overBy).toBeCloseTo(33.33, 2)
    expect(buildReminderMessage(s, false).body).toBe(overToday("33"))
  })

  it("shows at least ฿1 for a tiny overBy when over today", () => {
    // สูตรจริงไม่ให้ state over ที่ overBy < 0.5 จึงกำหนดค่าเอง
    const s: Spendable = { ...spendOf(), state: "over", overBy: 0.2 }
    expect(buildReminderMessage(s, false).body).toBe(overToday("1"))
  })

  it("says there is no money this period at exactly zero", () => {
    const s = spendOf({ openingRows: [opening(6000)] })
    expect(s.state).toBe("negative")
    expect(buildReminderMessage(s, false)).toEqual({ title: TITLE, body: ZERO })
  })

  it("treats a deficit under half a baht as zero", () => {
    expect(bodyOf({ openingRows: [opening(5999.7)] })).toBe(ZERO)
  })

  it("never prints -0", () => {
    // งบวันนี้ 1000, ใช้ไป 1000.3 → เหลือ -0.3 (state ok)
    const s = spendOf({ openingRows: [opening(16000)], transactions: [...EXPENSES, exp(TODAY, 1000.3)] })
    expect(s.state).toBe("ok")
    expect(buildReminderMessage(s, false).body).toBe(ok("0"))
  })

  it("never prints NaN for unusable amounts", () => {
    const body = bodyOf({
      transactions: [...EXPENSES, exp("2026-12-06", "abc"), exp("2026-12-07", ""), exp("2026-12-08", Number.NaN)],
      envelopes: [{ id: "e", name: "x", amount: "oops" }],
    })
    expect(body).toBe(ok("900"))
  })
})

// ไม่อยู่ในสเปก: ตัวช่วยที่ cron ใช้ตัดช่วงรายการที่ดึง — ตัดแล้วข้อความต้องไม่เปลี่ยน
describe("reminderTxSince", () => {
  const envelopes = [{ id: "food", name: "ค่าอาหาร", amount: 2000 }]
  const transactions = [
    exp("2026-11-28", 800, { envelope_id: "food" }),
    exp("2026-12-01", 500, { envelope_id: "food" }), // วันแรกของรอบพอดี
    exp("2026-12-09", 700),
    exp("2026-12-10", 1000),
  ]

  it("is null without an opening balance", () => {
    expect(reminderTxSince(input({ openingRows: [] }))).toBeNull()
  })

  it("is the opening date when there are no envelopes", () => {
    expect(reminderTxSince(input({ openingRows: [opening(9000, "2026-12-10")] }))).toBe("2026-12-10")
  })

  it("reaches back to the period start for envelope users, without changing the result", () => {
    for (const incomeSources of [monthly(1), []]) {
      const over_ = { openingRows: [opening(9000, "2026-12-10")], envelopes, transactions, incomeSources }
      const since = reminderTxSince(input(over_)) as string
      expect(since).toBe("2026-12-01")
      const trimmed = spendOf({ ...over_, transactions: transactions.filter((t) => t.date >= since) })
      expect(trimmed.availableToday).toBe(spendOf(over_).availableToday)
      expect(trimmed.availableToday).toBe(650) // (9000 - 1000 - 1500) / 10
    }
  })
})
