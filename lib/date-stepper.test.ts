import { readFileSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import * as dateStepper from "./date-stepper"

const { labelForDate, stepDate } = dateStepper

type QuickSavePlan = { date: string; isToday: boolean; toastDate: string | null }
type DateStepperWithQuickSave = typeof dateStepper & {
  planQuickSave: (selectedDate: string, today: string) => QuickSavePlan | null
  quickSaveToastMessage: (
    itemText: string,
    amountText: string,
    toastDate: string | null,
    envelopeSkipped: boolean,
  ) => string
}
const { planQuickSave, quickSaveToastMessage } = dateStepper as DateStepperWithQuickSave

const TODAY = "2026-12-23"
const RELATIVE = /^(วันนี้|เมื่อวาน|\d+ วันก่อน)$/

describe("stepDate", () => {
  it("steps back one day", () => {
    expect(stepDate("2026-12-23", -1)).toBe("2026-12-22")
  })

  it("rolls over months, years and leap days", () => {
    expect(stepDate("2026-12-01", -1)).toBe("2026-11-30")
    expect(stepDate("2027-01-01", -1)).toBe("2026-12-31")
    expect(stepDate("2024-02-29", 1)).toBe("2024-03-01")
  })

  it("returns invalid input unchanged", () => {
    expect(stepDate("not-a-date", -1)).toBe("not-a-date")
  })
})

// The stepper disables "next" with `date >= today`, which relies on ISO strings sorting chronologically
describe("ISO date ordering", () => {
  it("orders stepped dates as strings, across a year boundary too", () => {
    expect(stepDate(TODAY, 1) >= TODAY).toBe(true)
    expect(stepDate("2025-12-31", 1) >= "2025-12-31").toBe(true)
    expect(stepDate(TODAY, -1) >= TODAY).toBe(false)
  })
})

describe("labelForDate", () => {
  it("uses relative labels for today and the past 6 days", () => {
    expect(labelForDate("2026-12-23", TODAY)).toBe("วันนี้")
    expect(labelForDate("2026-12-22", TODAY)).toBe("เมื่อวาน")
    expect(labelForDate("2026-12-21", TODAY)).toBe("2 วันก่อน")
    expect(labelForDate("2026-12-17", TODAY)).toBe("6 วันก่อน")
  })

  it("uses the short date form for 7+ days ago", () => {
    const label = labelForDate("2026-12-16", TODAY)
    expect(label).not.toBe("")
    expect(label).not.toMatch(RELATIVE)
  })

  it("uses the short date form for future dates", () => {
    const label = labelForDate("2026-12-24", TODAY)
    expect(label).not.toBe("")
    expect(label).not.toMatch(RELATIVE)
  })

  it("returns an empty string for invalid input", () => {
    expect(labelForDate("garbage", TODAY)).toBe("")
  })
})

describe("planQuickSave", () => {
  it("plans today with isToday=true and no toastDate", () => {
    expect(planQuickSave("2026-12-23", TODAY)).toEqual({
      date: "2026-12-23",
      isToday: true,
      toastDate: null,
    })
  })

  it("plans yesterday with isToday=false and toastDate='เมื่อวาน'", () => {
    expect(planQuickSave("2026-12-22", TODAY)).toEqual({
      date: "2026-12-22",
      isToday: false,
      toastDate: "เมื่อวาน",
    })
  })

  it("plans 2–6 days ago with relative toastDate", () => {
    expect(planQuickSave("2026-12-21", TODAY)).toEqual({
      date: "2026-12-21",
      isToday: false,
      toastDate: "2 วันก่อน",
    })
    expect(planQuickSave("2026-12-17", TODAY)).toEqual({
      date: "2026-12-17",
      isToday: false,
      toastDate: "6 วันก่อน",
    })
  })

  it("plans 7+ days ago with a non-relative short date toastDate", () => {
    const plan = planQuickSave("2026-12-16", TODAY)
    expect(plan).not.toBeNull()
    expect(plan?.date).toBe("2026-12-16")
    expect(plan?.isToday).toBe(false)
    expect(plan?.toastDate).toBeTruthy()
    expect(plan?.toastDate).not.toMatch(RELATIVE)
  })

  it("plans future dates from native picker with isToday=false and non-empty toastDate", () => {
    const plan = planQuickSave("2026-12-24", TODAY)
    expect(plan).not.toBeNull()
    expect(plan?.date).toBe("2026-12-24")
    expect(plan?.isToday).toBe(false)
    expect(plan?.toastDate).toBeTruthy()
    expect(plan?.toastDate).not.toMatch(RELATIVE)
  })

  it("returns null for empty or invalid selectedDate or today", () => {
    expect(planQuickSave("", TODAY)).toBeNull()
    expect(planQuickSave("   ", TODAY)).toBeNull()
    expect(planQuickSave("2026-02-30", TODAY)).toBeNull()
    expect(planQuickSave("not-a-date", TODAY)).toBeNull()
    expect(planQuickSave(TODAY, "")).toBeNull()
  })
})

describe("quickSaveToastMessage", () => {
  it("formats today without date parenthetical", () => {
    expect(quickSaveToastMessage("กาแฟ", "฿50", null, false)).toBe("บันทึก กาแฟ ฿50 แล้ว")
  })

  it("formats non-today with date parenthetical", () => {
    expect(quickSaveToastMessage("กาแฟ", "฿50", "เมื่อวาน", false)).toBe("บันทึก กาแฟ ฿50 (เมื่อวาน) แล้ว")
  })

  it("formats non-today with envelopeSkipped suffix", () => {
    expect(quickSaveToastMessage("กาแฟ", "฿50", "เมื่อวาน", true)).toBe(
      "บันทึก กาแฟ ฿50 (เมื่อวาน) แล้ว (ไม่ได้หักจากซอง เพราะโหลดซองไม่สำเร็จ)",
    )
  })

  it("formats today with envelopeSkipped suffix", () => {
    expect(quickSaveToastMessage("กาแฟ", "฿50", null, true)).toBe(
      "บันทึก กาแฟ ฿50 แล้ว (ไม่ได้หักจากซอง เพราะโหลดซองไม่สำเร็จ)",
    )
  })
})

function astNodes(root: ts.Node): ts.Node[] {
  const out: ts.Node[] = []
  const visit = (n: ts.Node) => {
    out.push(n)
    ts.forEachChild(n, visit)
  }
  visit(root)
  return out
}

function enclosingFunction(node: ts.Node): ts.Node | undefined {
  let cur: ts.Node | undefined = node.parent
  while (cur) {
    if (ts.isFunctionLike(cur)) return cur
    cur = cur.parent
  }
  return undefined
}

function unwrapParens(expr: ts.Expression): ts.Expression {
  let cur = expr
  while (ts.isParenthesizedExpression(cur)) cur = cur.expression
  return cur
}

export function quickSaveDateProblems(source: string): string[] {
  const sf = ts.createSourceFile("QuickAddModal.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const all = astNodes(sf)

  let fnNode: ts.FunctionLikeDeclaration | undefined
  for (const n of all) {
    if (ts.isFunctionDeclaration(n) && n.name?.text === "handleQuickSave") {
      fnNode = n
      break
    }
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === "handleQuickSave" &&
      n.initializer &&
      (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
    ) {
      fnNode = n.initializer
      break
    }
  }
  if (!fnNode) return ["handleQuickSave not found"]

  const fnAll = astNodes(fnNode)
  const problems: string[] = []

  // Variables initialized from planQuickSave(...) or isValidDateString(...) or todayLocal()
  const planOrDateGuardVars = new Set<string>(["quickSavePlan", "plan", "date", "selectedDate"])
  const todayVars = new Set<string>()
  for (const n of all) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const initCalls = astNodes(n.initializer).filter(ts.isCallExpression)
      if (initCalls.some((c) => /^(planQuickSave|isValidDateString)$/.test(c.expression.getText(sf)))) {
        planOrDateGuardVars.add(n.name.text)
      }
      if (
        ts.isCallExpression(unwrapParens(n.initializer)) &&
        (unwrapParens(n.initializer) as ts.CallExpression).expression.getText(sf) === "todayLocal"
      ) {
        todayVars.add(n.name.text)
      }
    }
  }

  const propDateUsesTodayLocal = (obj: ts.ObjectLiteralExpression): boolean => {
    const prop = obj.properties.find((p) => {
      if (ts.isShorthandPropertyAssignment(p)) return p.name.text === "date"
      if (ts.isPropertyAssignment(p)) return p.name.getText(sf).replace(/["']/g, "") === "date"
      return false
    })
    if (!prop) return true
    if (ts.isShorthandPropertyAssignment(prop)) return false
    if (!ts.isPropertyAssignment(prop)) return true
    const callsInInit = astNodes(prop.initializer).filter(ts.isCallExpression)
    const callsTodayLocal = callsInInit.some((c) => c.expression.getText(sf) === "todayLocal")
    const callsPlan = callsInInit.some((c) => c.expression.getText(sf) === "planQuickSave")
    return callsTodayLocal && !callsPlan
  }

  // 1. .insert({ ... }) passes date: todayLocal() instead of selected/planned date
  const insertCall = fnAll.find(
    (n): n is ts.CallExpression =>
      ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "insert",
  )
  const insertObj = insertCall && insertCall.arguments[0] && ts.isObjectLiteralExpression(insertCall.arguments[0])
    ? insertCall.arguments[0]
    : undefined
  if (!insertObj || propDateUsesTodayLocal(insertObj)) {
    problems.push("1: insert uses todayLocal() instead of selected/planned date")
  }

  // 2. new CustomEvent("incomeRecorded", ...) passes date: todayLocal() instead of selected/planned date
  const incomeEvent = fnAll.find(
    (n): n is ts.NewExpression =>
      ts.isNewExpression(n) &&
      n.expression.getText(sf) === "CustomEvent" &&
      !!n.arguments &&
      n.arguments.length >= 1 &&
      ts.isStringLiteralLike(n.arguments[0]) &&
      n.arguments[0].text === "incomeRecorded",
  )
  let detailObj: ts.ObjectLiteralExpression | undefined
  if (incomeEvent?.arguments?.[1] && ts.isObjectLiteralExpression(incomeEvent.arguments[1])) {
    const detailProp = incomeEvent.arguments[1].properties.find(
      (p): p is ts.PropertyAssignment =>
        ts.isPropertyAssignment(p) && p.name.getText(sf).replace(/["']/g, "") === "detail",
    )
    if (detailProp && ts.isObjectLiteralExpression(detailProp.initializer)) {
      detailObj = detailProp.initializer
    }
  }
  if (!detailObj || propDateUsesTodayLocal(detailObj)) {
    problems.push("2: incomeRecorded event uses todayLocal() instead of selected/planned date")
  }

  // 3. setTodayTx(...) prepend on save (not undo delete filter) is NOT guarded by an if checking today
  const isTodayCondition = (expr: ts.Expression): boolean =>
    astNodes(expr).some((n) => {
      if (ts.isIdentifier(n) && n.text === "isToday") return true
      if (ts.isPropertyAccessExpression(n) && n.name.text === "isToday") return true
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        return [n.left, n.right].some((side) => {
          const u = unwrapParens(side)
          if (ts.isCallExpression(u) && u.expression.getText(sf) === "todayLocal") return true
          if (ts.isIdentifier(u) && todayVars.has(u.text)) return true
          return false
        })
      }
      return false
    })

  const saveSetTodayCalls = fnAll.filter(
    (n): n is ts.CallExpression =>
      ts.isCallExpression(n) &&
      n.expression.getText(sf) === "setTodayTx" &&
      enclosingFunction(n) === fnNode,
  )
  const allGuardedByToday =
    saveSetTodayCalls.length > 0 &&
    saveSetTodayCalls.every((call) => {
      let cur: ts.Node | undefined = call.parent
      while (cur && cur !== fnNode) {
        if (
          ts.isIfStatement(cur) &&
          call.pos >= cur.thenStatement.pos &&
          call.end <= cur.thenStatement.end &&
          isTodayCondition(cur.expression)
        ) {
          return true
        }
        cur = cur.parent
      }
      return false
    })
  if (!allGuardedByToday) {
    problems.push("3: setTodayTx on save is not guarded by an if checking today")
  }

  // 4. handleQuickSave has no empty/invalid date guard OR frequent-item button disabled lacks empty-date protection
  const hasEmptyDateGuardExpr = (expr: ts.Expression): boolean =>
    astNodes(expr).some((n) => {
      if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) {
        const op = unwrapParens(n.operand)
        if (ts.isIdentifier(op) && planOrDateGuardVars.has(op.text)) return true
        if (ts.isCallExpression(op) && /^(planQuickSave|isValidDateString)$/.test(op.expression.getText(sf))) {
          return true
        }
        if (
          ts.isCallExpression(op) &&
          ts.isPropertyAccessExpression(op.expression) &&
          op.expression.name.text === "trim" &&
          ts.isIdentifier(op.expression.expression) &&
          planOrDateGuardVars.has(op.expression.expression.text)
        ) {
          return true
        }
      }
      if (
        ts.isBinaryExpression(n) &&
        (n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken)
      ) {
        const sides = [unwrapParens(n.left), unwrapParens(n.right)]
        const hasGuardVar = sides.some((s) => ts.isIdentifier(s) && planOrDateGuardVars.has(s.text))
        const hasNullOrEmpty = sides.some(
          (s) => s.kind === ts.SyntaxKind.NullKeyword || (ts.isStringLiteralLike(s) && s.text === ""),
        )
        if (hasGuardVar && hasNullOrEmpty) return true
      }
      return false
    })

  const insertPos = insertCall ? insertCall.pos : fnNode.end
  const hasFnDateGuard = fnAll.some(
    (n) =>
      ts.isIfStatement(n) &&
      n.pos < insertPos &&
      enclosingFunction(n) === fnNode &&
      hasEmptyDateGuardExpr(n.expression) &&
      astNodes(n.thenStatement).some(ts.isReturnStatement),
  )

  const quickSaveButtons = all.filter((n): n is ts.JsxOpeningElement | ts.JsxSelfClosingElement => {
    if (!ts.isJsxOpeningElement(n) && !ts.isJsxSelfClosingElement(n)) return false
    if (n.tagName.getText(sf) !== "button") return false
    return n.attributes.properties.some(
      (attr) =>
        ts.isJsxAttribute(attr) &&
        attr.name.getText(sf) === "onClick" &&
        !!attr.initializer &&
        astNodes(attr.initializer).some(
          (c) => ts.isCallExpression(c) && c.expression.getText(sf) === "handleQuickSave",
        ),
    )
  })
  const hasButtonDateDisabled =
    quickSaveButtons.length > 0 &&
    quickSaveButtons.every((btn) =>
      btn.attributes.properties.some(
        (attr) =>
          ts.isJsxAttribute(attr) &&
          attr.name.getText(sf) === "disabled" &&
          !!attr.initializer &&
          ts.isJsxExpression(attr.initializer) &&
          !!attr.initializer.expression &&
          hasEmptyDateGuardExpr(attr.initializer.expression),
      ),
    )

  if (!hasFnDateGuard || !hasButtonDateDisabled) {
    problems.push("4: missing empty/invalid date guard in handleQuickSave or frequent-item button disabled")
  }

  // 5. handleQuickSave success toast does not use quickSaveToastMessage or toastDate / labelForDate
  const usesToastHelper = (node: ts.Node): boolean =>
    astNodes(node).some(
      (n) => ts.isIdentifier(n) && /^(quickSaveToastMessage|toastDate|labelForDate)$/.test(n.text),
    )

  const successToast = fnAll.find(
    (n): n is ts.CallExpression =>
      ts.isCallExpression(n) &&
      n.expression.getText(sf) === "showToast" &&
      enclosingFunction(n) === fnNode &&
      n.arguments.length >= 2 &&
      ts.isStringLiteralLike(n.arguments[1]) &&
      n.arguments[1].text === "success",
  )
  let toastUsesDate = false
  if (successToast && successToast.arguments[0]) {
    const msgArg = successToast.arguments[0]
    if (usesToastHelper(msgArg)) {
      toastUsesDate = true
    } else if (ts.isIdentifier(msgArg)) {
      const decl = fnAll.find(
        (n): n is ts.VariableDeclaration =>
          ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === msgArg.text,
      )
      if (decl?.initializer && usesToastHelper(decl.initializer)) toastUsesDate = true
    }
  }
  if (!toastUsesDate) {
    problems.push("5: success toast does not use quickSaveToastMessage or toastDate/labelForDate")
  }

  return problems
}

describe("QuickAddModal quick-save date guard", () => {
  it("detects all 5 defects on the buggy handleQuickSave snippet", () => {
    const buggySnippet = `
      function QuickAddModal() {
        const [date] = useState(todayLocal())
        const handleQuickSave = async (item: TopItem) => {
          if (loading || savingRef.current) return
          const { data, error } = await supabase.from("transactions").insert({
            name: item.name,
            amount: item.amount,
            date: todayLocal(),
            type,
          }).select("id").single()
          if (error || !data) return
          if (type === "income") window.dispatchEvent(new CustomEvent("incomeRecorded", { detail: { date: todayLocal() } }))
          if (!batch) {
            onClose()
          } else if (session === batchSessionRef.current) {
            setTodayTx(prev => [{ id: data.id, name: item.name, amount: item.amount, type, kind: "regular" }, ...prev])
          }
          showToast(\`บันทึก \${item.name} แล้ว\`, "success", {
            label: "ยกเลิก",
            onClick: async () => {
              setTodayTx(prev => prev.filter(r => r.id !== data.id))
            },
          })
        }
        return (
          <button disabled={loading} onClick={() => handleQuickSave(item)}>
            save
          </button>
        )
      }
    `
    expect(quickSaveDateProblems(buggySnippet)).toHaveLength(5)

    const fixedSnippet = `
      function QuickAddModal() {
        const [date] = useState(todayLocal())
        const quickSavePlan = planQuickSave(date, todayLocal())
        const handleQuickSave = async (item: TopItem) => {
          if (loading || savingRef.current || !quickSavePlan) return
          const { data, error } = await supabase.from("transactions").insert({
            name: item.name,
            amount: item.amount,
            date: quickSavePlan.date,
            type,
          }).select("id").single()
          if (error || !data) return
          if (type === "income") window.dispatchEvent(new CustomEvent("incomeRecorded", { detail: { date: quickSavePlan.date } }))
          if (!batch) {
            onClose()
          } else if (session === batchSessionRef.current) {
            if (quickSavePlan.isToday) {
              setTodayTx(prev => [{ id: data.id, name: item.name, amount: item.amount, type, kind: "regular" }, ...prev])
            }
          }
          showToast(quickSaveToastMessage(item.name, formatBaht(item.amount), quickSavePlan.toastDate, false), "success", {
            label: "ยกเลิก",
            onClick: async () => {
              setTodayTx(prev => prev.filter(r => r.id !== data.id))
            },
          })
        }
        return (
          <button disabled={loading || !quickSavePlan} onClick={() => handleQuickSave(item)}>
            save
          </button>
        )
      }
    `
    expect(quickSaveDateProblems(fixedSnippet)).toEqual([])
    expect(
      quickSaveDateProblems(fixedSnippet.replace("disabled={loading || !quickSavePlan}", "disabled={loading}")),
    ).toEqual(["4: missing empty/invalid date guard in handleQuickSave or frequent-item button disabled"])
    expect(
      quickSaveDateProblems(
        fixedSnippet.replace("if (loading || savingRef.current || !quickSavePlan) return", "if (loading) return"),
      ),
    ).toEqual(["4: missing empty/invalid date guard in handleQuickSave or frequent-item button disabled"])
  })

  it("passes on app/components/QuickAddModal.tsx", () => {
    const realSource = readFileSync(join(__dirname, "../app/components/QuickAddModal.tsx"), "utf8")
    expect(quickSaveDateProblems(realSource)).toEqual([])
  })
})

