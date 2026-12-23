// Static guards: อ่านซอร์สจริง (ผ่าน TypeScript AST จึงไม่สับสนกับคอมเมนต์/สตริง)
// กันบั๊ก UI/ความปลอดภัยที่เคยแก้แล้วกลับมาอีก — แต่ละ detector มีตัวอย่าง "โค้ดแบบเก่า" พิสูจน์ว่าจับได้จริง
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import vm from "node:vm"
import ts from "typescript"
import { escapeHtml } from "./html-escape"

const ROOT = resolve(__dirname, "..")
const read = (path: string) => readFileSync(join(ROOT, path), "utf8")

function walk(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const full = join(ROOT, dir, name)
    const rel = relative(ROOT, full)
    return statSync(full).isDirectory() ? walk(rel) : [rel]
  })
}

const appFiles = walk("app").filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
const apiFiles = appFiles.filter((f) => f.startsWith("app/api/"))

const parse = (file: string, source: string) =>
  ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
const load = (file: string) => parse(file, read(file))

function nodes(root: ts.Node): ts.Node[] {
  const out: ts.Node[] = []
  const visit = (n: ts.Node) => {
    out.push(n)
    ts.forEachChild(n, visit)
  }
  visit(root)
  return out
}
const calls = (root: ts.Node) => nodes(root).filter(ts.isCallExpression)
const at = (sf: ts.SourceFile, n: ts.Node) => `${sf.fileName}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`

function textParts(root: ts.Node): { node: ts.Node; text: string }[] {
  const out: { node: ts.Node; text: string }[] = []
  for (const n of nodes(root)) {
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      out.push({ node: n, text: n.text })
    }
  }
  return out
}

// ---------- 1. native dialogs ----------
function nativeDialogs(sf: ts.SourceFile): string[] {
  const names = ["alert", "confirm", "prompt"]
  return calls(sf)
    .filter((c) => {
      const e = c.expression
      if (ts.isIdentifier(e)) return names.includes(e.text)
      return ts.isPropertyAccessExpression(e) && names.includes(e.name.text) && /^(window|globalThis|self)$/.test(e.expression.getText(sf))
    })
    .map((c) => at(sf, c))
}

describe("guard 1: no native alert/confirm/prompt in app", () => {
  it("detects old-style calls but not comments or showConfirm", () => {
    const bad = parse("x.tsx", `if (confirm("ลบ?")) window.alert("x"); prompt("y")`)
    expect(nativeDialogs(bad)).toHaveLength(3)
    const good = parse("x.tsx", `// confirm("x")\nshowConfirm(true); const prompt = build(); onConfirm(); "alert(1)"`)
    expect(nativeDialogs(good)).toEqual([])
  })
  it("app has none", () => {
    expect(appFiles.length).toBeGreaterThan(30)
    expect(appFiles.flatMap((f) => nativeDialogs(load(f)))).toEqual([])
  })
})

// ---------- 2. emoji ----------
// ลูกศรในข้อความธรรมดาเป็นข้อยกเว้นที่จดไว้ใน CLAUDE.md; สัญลักษณ์ที่เคยใช้แทนไอคอนในปุ่มถือว่าผิด
const EMOJI = /(?![©®™\u2190-\u21FF])\p{Extended_Pictographic}|\p{Regional_Indicator}|\uFE0F|[✓✔✕✖✗✘☰○]/u
const emojiIn = (sf: ts.SourceFile) => textParts(sf).filter((p) => EMOJI.test(p.text)).map((p) => `${at(sf, p.node)} ${p.text.trim().slice(0, 40)}`)

describe("guard 2: no emoji in app strings/JSX (business, courses exempt)", () => {
  it("detects emoji and icon-like symbols", () => {
    expect(emojiIn(parse("x.tsx", `const a = <button>✕</button>; const b = "\u{1F4B0} เงิน"; const c = \`ok ✅ \${x}\``))).toHaveLength(3)
    expect(emojiIn(parse("x.tsx", `// \u{1F4B0}\nconst a = "ก → ข © 2026 ฿"`))).toEqual([])
  })
  it("app has none", () => {
    const files = appFiles.filter((f) => !/^app\/(business|courses)\//.test(f))
    expect(files.flatMap((f) => emojiIn(load(f)))).toEqual([])
  })
})

// ---------- 3. console.log ----------
function consoleLogs(sf: ts.SourceFile): string[] {
  return calls(sf)
    .filter((c) => /^console\.(log|info|debug|table|dir|trace)$/.test(c.expression.getText(sf)))
    .map((c) => at(sf, c))
}

describe("guard 3: no console.log (or info/debug/table) in app", () => {
  it("detects console.log", () => {
    expect(consoleLogs(parse("x.ts", `console.log(transactions)\n// console.log(1)\nconsole.error("x")`))).toEqual(["x.ts:1"])
  })
  it("app has none", () => {
    expect(appFiles.flatMap((f) => consoleLogs(load(f)))).toEqual([])
  })
})

// ---------- 4. AI routes: auth first, no raw model text ----------
const AI_ROUTES = ["app/api/chat/route.ts", "app/api/ocr/route.ts", "app/api/parse-transaction/route.ts"]

function authProblems(sf: ts.SourceFile): string[] {
  const fns = nodes(sf).filter(ts.isFunctionDeclaration)
  const post = fns.find((f) => f.name?.text === "POST")
  if (!post) return ["no POST"]
  // ชื่อที่เรียกแล้วออกเน็ต: fetch และฟังก์ชันในไฟล์ที่เรียก fetch
  const network = new Set(["fetch"])
  for (const f of fns) {
    if (f !== post && f.name && calls(f).some((c) => c.expression.getText(sf) === "fetch")) network.add(f.name.text)
  }
  const inPost = calls(post)
  const auth = inPost.find((c) => c.expression.getText(sf) === "getAuthUser")
  const external = inPost.filter((c) => network.has(c.expression.getText(sf)))
  const problems: string[] = []
  if (!auth) problems.push("getAuthUser not called")
  if (external.length === 0) problems.push("no model call found (detector out of date)")
  if (auth && external.some((c) => c.pos < auth.pos)) problems.push("model called before auth")
  const guard = nodes(post)
    .filter(ts.isIfStatement)
    .find((s) => s.expression.getText(sf) === "!user" && /return[\s\S]*status:\s*401/.test(s.thenStatement.getText(sf)))
  if (!guard) problems.push("no 401 return for !user")
  else if (external.some((c) => c.pos < guard.end)) problems.push("model called before the 401 guard")
  return problems
}

const RAW_NAMES = /^(raw|rawText|ocrText|modelText|llmText)$/
function rawFields(sf: ts.SourceFile): string[] {
  return calls(sf)
    .filter((c) => c.expression.getText(sf) === "NextResponse.json" && c.arguments.length > 0)
    .flatMap((c) =>
      nodes(c.arguments[0])
        .filter((n) => {
          if (ts.isShorthandPropertyAssignment(n)) return RAW_NAMES.test(n.name.text)
          if (ts.isSpreadAssignment(n)) return RAW_NAMES.test(n.expression.getText(sf))
          if (ts.isPropertyAssignment(n)) return RAW_NAMES.test(n.name.getText(sf)) || RAW_NAMES.test(n.initializer.getText(sf))
          return false
        })
        .map((n) => at(sf, n))
    )
}

describe("guard 4: AI routes check auth first and never return raw model text", () => {
  it("detects missing auth, late auth and raw field", () => {
    const noAuth = parse("r.ts", `export async function POST(req) { await fetch(u); return NextResponse.json({ raw }) }`)
    expect(authProblems(noAuth)).toContain("getAuthUser not called")
    expect(rawFields(noAuth)).toHaveLength(1)
    const late = parse(
      "r.ts",
      `export async function POST(req) { await fetch(u); const user = await getAuthUser(req); if (!user) return NextResponse.json({}, { status: 401 }) }`
    )
    expect(authProblems(late)).toContain("model called before auth")
  })
  it("every route that talks to Gemini/Typhoon is in the checked list", () => {
    const talking = apiFiles.filter((f) => /generativelanguage\.googleapis|api\.opentyphoon/.test(read(f)))
    expect(talking.sort()).toEqual([...AI_ROUTES].sort())
  })
  it.each(AI_ROUTES)("%s", (file) => {
    const sf = load(file)
    expect(authProblems(sf)).toEqual([])
    expect(rawFields(sf)).toEqual([])
  })
})

// ---------- 5. chat route does not log model replies ----------
function nonLiteralLogs(sf: ts.SourceFile): string[] {
  return calls(sf)
    .filter((c) => /^console\./.test(c.expression.getText(sf)) && c.arguments.some((a) => !ts.isStringLiteralLike(a)))
    .map((c) => at(sf, c))
}

describe("guard 5: chat route logs nothing but fixed strings", () => {
  it("detects logging the model response", () => {
    expect(nonLiteralLogs(parse("r.ts", `console.log("Gemini:", JSON.stringify(data)); console.error("failed")`))).toEqual(["r.ts:1"])
  })
  it("app/api/chat/route.ts", () => {
    expect(nonLiteralLogs(load("app/api/chat/route.ts"))).toEqual([])
  })
})

// ---------- 6. Gemini key only in header ----------
function keyProblems(sf: ts.SourceFile): string[] {
  const inUrl = textParts(sf)
    .filter((p) => /[?&]key=/.test(p.text))
    .map((p) => `${at(sf, p.node)} key in URL`)
  const misuse = nodes(sf)
    .filter((n): n is ts.PropertyAccessExpression => ts.isPropertyAccessExpression(n) && n.getText(sf) === "process.env.GEMINI_API_KEY")
    .filter((n) => {
      let p: ts.Node = n.parent
      while (ts.isBinaryExpression(p) || ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p)) p = p.parent
      return !(ts.isPropertyAssignment(p) && p.name.getText(sf).replace(/["']/g, "") === "x-goog-api-key")
    })
    .map((n) => `${at(sf, n)} key used outside x-goog-api-key header`)
  return [...inUrl, ...misuse]
}

describe("guard 6: Gemini key is sent via x-goog-api-key header only", () => {
  it("detects ?key= in the URL", () => {
    const old = parse("r.ts", "fetch(`https://x/y:generateContent?key=${process.env.GEMINI_API_KEY}`)")
    expect(keyProblems(old)).toHaveLength(2)
  })
  it("app/api", () => {
    expect(apiFiles.flatMap((f) => keyProblems(load(f)))).toEqual([])
    for (const f of AI_ROUTES) {
      expect(read(f), f).toMatch(/"x-goog-api-key":\s*process\.env\.GEMINI_API_KEY/)
    }
  })
})

// ---------- 7. pinned models ----------
describe("guard 7: model names are pinned (changing a model needs the user's approval)", () => {
  const sources = [...appFiles, ...walk("lib").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))]

  it("Gemini models per file", () => {
    const found = sources.flatMap((f) =>
      textParts(load(f)).flatMap((p) => (p.text.match(/gemini-[\w.-]+/gi) ?? []).map((m) => `${f} ${m}`))
    )
    expect(found.sort()).toEqual([
      "app/api/chat/route.ts gemini-2.5-flash",
      "app/api/ocr/route.ts gemini-2.5-flash",
      "app/api/parse-transaction/route.ts gemini-2.5-flash",
    ])
  })
  it("Typhoon models", () => {
    const found = sources.flatMap((f) => {
      const sf = load(f)
      return nodes(sf)
        .filter((n): n is ts.PropertyAssignment => ts.isPropertyAssignment(n) && n.name.getText(sf) === "model")
        .map((n) => (ts.isStringLiteralLike(n.initializer) ? `${f} ${n.initializer.text}` : `${f} non-literal`))
    })
    expect(found.sort()).toEqual(["app/api/ocr/route.ts typhoon-ocr", "app/api/ocr/route.ts typhoon-v2.5-30b-a3b-instruct"])
  })
})

// ---------- 8. client code uses getCurrentUser ----------
function getUserCalls(sf: ts.SourceFile): string[] {
  return calls(sf)
    .filter((c) => /\bauth\??\.getUser$/.test(c.expression.getText(sf)))
    .map((c) => at(sf, c))
}
const isClientFile = (sf: ts.SourceFile) => {
  const first = sf.statements[0]
  const directive = !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use client"
  // hook ที่ไม่มี directive แต่ใช้ browser client ก็ถือเป็นฝั่ง client
  const browserClient = sf.statements.some(
    (s) => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === "@/lib/supabase"
  )
  return directive || browserClient
}

describe("guard 8: client files never call supabase.auth.getUser()", () => {
  it("detects the old call", () => {
    const old = parse("c.tsx", `"use client"\nconst { data } = await supabase.auth.getUser()`)
    expect(isClientFile(old)).toBe(true)
    expect(getUserCalls(old)).toEqual(["c.tsx:2"])
  })
  it("app client files", () => {
    const clients = appFiles.filter((f) => !f.startsWith("app/api/")).map(load).filter(isClientFile)
    expect(clients.length).toBeGreaterThan(20)
    expect(clients.flatMap(getUserCalls)).toEqual([])
  })
})

// ---------- 9. ExportPDF escapes user text ----------
function unescapedInHtml(sf: ts.SourceFile): string[] {
  return nodes(sf)
    .filter((n): n is ts.PropertyAccessExpression => ts.isPropertyAccessExpression(n) && /^t\.(name|category|note|date)$/.test(n.getText(sf)))
    .filter((n) => {
      let escaped = false
      for (let p: ts.Node = n; p.parent; p = p.parent) {
        if (ts.isCallExpression(p.parent) && p.parent.expression.getText(sf) === "escapeHtml") escaped = true
        if (ts.isTemplateSpan(p.parent)) return !escaped
      }
      return false
    })
    .map((n) => `${at(sf, n)} ${n.getText(sf)}`)
}

describe("guard 9: ExportPDF escapes user text before innerHTML", () => {
  const file = "app/components/ExportPDF.tsx"
  it("detects unescaped interpolation", () => {
    const old = parse("e.tsx", "const h = `<td>${t.name}</td><td>${t.category || '-'}</td><td>${escapeHtml(t.note)}</td>`")
    expect(unescapedInHtml(old)).toHaveLength(2)
  })
  it("ExportPDF", () => {
    const sf = load(file)
    expect(unescapedInHtml(sf)).toEqual([])
    const escaped = calls(sf).filter((c) => c.expression.getText(sf) === "escapeHtml").map((c) => c.arguments[0].getText(sf))
    expect(escaped.join(" ")).toMatch(/t\.name/)
    expect(escaped.join(" ")).toMatch(/t\.category/)
    expect(escaped.join(" ")).toMatch(/t\.note/)
    expect(read(file)).toMatch(/import \{ escapeHtml \} from "@\/lib\/html-escape"/)
    expect(escapeHtml(`<img src=x onerror="a">&'`)).not.toMatch(/[<>"']/)
  })
  it("no other raw HTML sink appears in app", () => {
    const sinks = appFiles.filter((f) => /\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|dangerouslySetInnerHTML|document\.write/.test(read(f)))
    expect(sinks).toEqual([file])
  })
})

// ---------- 10. chat markdown: no images, no links ----------
function markdownProblems(sf: ts.SourceFile): string[] {
  const out: string[] = []
  for (const n of nodes(sf)) {
    if (!(ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) || n.tagName.getText(sf) !== "ReactMarkdown") continue
    const attr = (name: string) =>
      n.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(sf) === name)?.initializer?.getText(sf) ?? ""
    const disallowed = attr("disallowedElements")
    if (!/["']img["']/.test(disallowed)) out.push(`${at(sf, n)} img allowed`)
    const components = attr("components")
    const linksOff = /["']a["']/.test(disallowed) || (/\ba\s*:/.test(components) && !/<a[\s>/]|href/.test(components))
    if (!linksOff) out.push(`${at(sf, n)} links allowed`)
    if (attr("rehypePlugins")) out.push(`${at(sf, n)} rehypePlugins (raw HTML risk)`)
  }
  return out
}

describe("guard 10: ReactMarkdown blocks images and links from the AI", () => {
  it("detects a bare ReactMarkdown", () => {
    expect(markdownProblems(parse("m.tsx", `const a = <ReactMarkdown>{x}</ReactMarkdown>`))).toHaveLength(2)
  })
  it("every ReactMarkdown in app", () => {
    const users = appFiles.filter((f) => /<ReactMarkdown/.test(read(f)))
    expect(users).toContain("app/ai/page.tsx")
    expect(users.flatMap((f) => markdownProblems(load(f)))).toEqual([])
  })
})

// ---------- 11. service worker click only opens same origin (รัน sw.js จริงใน sandbox) ----------
const ORIGIN = "https://app.example"

async function clickNotification(source: string, url: unknown, existing: boolean): Promise<string[]> {
  const handlers: Record<string, (e: unknown) => void> = {}
  const opened: string[] = []
  const client = {
    url: `${ORIGIN}/planning`,
    focus: async () => client,
    navigate: async (u: string) => void opened.push(u),
  }
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => void (handlers[type] = fn),
    skipWaiting: () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => (existing ? [client] : []),
      openWindow: async (u: string) => void opened.push(u),
    },
  }
  vm.runInNewContext(source, { self, URL })
  let done: Promise<unknown> = Promise.resolve()
  handlers.notificationclick({
    notification: { close: () => {}, data: { url } },
    waitUntil: (p: Promise<unknown>) => void (done = p),
  })
  await done
  return opened
}

describe("guard 11: sw.js notificationclick opens only same-origin URLs", () => {
  const source = read("public/sw.js")
  const foreign = ["https://evil.example/x", "//evil.example/x", "javascript:alert(1)", "http://app.example/x", "data:text/html,x"]

  it.each([false, true])("foreign URLs fall back to home (existing window: %s)", async (existing) => {
    for (const url of foreign) {
      expect(await clickNotification(source, url, existing), url).toEqual([`${ORIGIN}/`])
    }
  })
  it.each([false, true])("own URL is opened (existing window: %s)", async (existing) => {
    expect(await clickNotification(source, "/?quickadd=1", existing)).toEqual([`${ORIGIN}/?quickadd=1`])
  })
  it("the harness catches an unchecked worker", async () => {
    const old = `self.addEventListener("notificationclick", (e) => e.waitUntil(self.clients.openWindow(e.notification.data.url)))`
    expect(await clickNotification(old, "https://evil.example/x", false)).toEqual(["https://evil.example/x"])
  })
})

// ---------- 12. security headers ----------
describe("guard 12: next.config.ts security headers", () => {
  const sf = load("next.config.ts")
  const headers = new Map<string, string>()
  for (const n of nodes(sf).filter(ts.isObjectLiteralExpression)) {
    const prop = (name: string) => {
      const p = n.properties.find((x): x is ts.PropertyAssignment => ts.isPropertyAssignment(x) && x.name.getText(sf) === name)
      return p && ts.isStringLiteralLike(p.initializer) ? p.initializer.text : undefined
    }
    const key = prop("key")
    const value = prop("value")
    if (key && value !== undefined) headers.set(key, value)
  }

  it("has the four headers", () => {
    expect(headers.get("X-Frame-Options")).toBe("DENY")
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin")
    expect(headers.get("Permissions-Policy")).toBe("camera=(self), microphone=(), geolocation=()")
  })
  it("applies them to every route", () => {
    expect(read("next.config.ts")).toMatch(
      /async headers\(\)\s*\{\s*return \[\{\s*source:\s*"\/:path\*",\s*headers:\s*securityHeaders\s*\}\]/
    )
  })
})

// ---------- 13. every Supabase write checks error ----------
// ตามผลของคำสั่งเขียนไปจนถึงตัวแปรที่รับ (รวมกรณีเก็บ builder/ฟังก์ชันไว้ก่อน) แล้วต้องมีการอ่าน error จริง
function usedElsewhere(scope: ts.Node, name: string, decl: ts.Node): boolean {
  return nodes(scope).some((n) => ts.isIdentifier(n) && n.text === name && n !== decl && n.pos > decl.pos)
}
function scopeOf(n: ts.Node): ts.Node {
  let p = n
  while (p.parent && !ts.isBlock(p)) p = p.parent
  return p
}
function errorChecked(expr: ts.Node, sf: ts.SourceFile, seen = new Set<ts.Node>()): boolean {
  if (seen.has(expr)) return false
  seen.add(expr)
  let node = expr
  for (;;) {
    const p: ts.Node = node.parent
    if (!p) return false
    if (ts.isVariableDeclaration(p)) {
      const scope = scopeOf(p)
      if (ts.isObjectBindingPattern(p.name)) {
        const el = p.name.elements.find((e) => (e.propertyName ?? e.name).getText(sf) === "error")
        return !!el && ts.isIdentifier(el.name) && usedElsewhere(scope, el.name.text, el.name)
      }
      if (!ts.isIdentifier(p.name)) return false
      const name = p.name.text
      if (nodes(scope).some((n) => ts.isPropertyAccessExpression(n) && n.getText(sf) === `${name}.error`)) return true
      // builder ที่ยังไม่ await — ตามทุกจุดที่เอาไปใช้
      const refs = nodes(scope).filter((n) => ts.isIdentifier(n) && n.text === name && n !== p.name && n.pos > p.pos)
      return refs.length > 0 && refs.some((r) => errorChecked(r, sf, seen))
    }
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === node) {
      if (!ts.isObjectLiteralExpression(p.left)) return false
      const el = p.left.properties.find((e) => e.name?.getText(sf) === "error")
      if (!el) return false
      const name = ts.isPropertyAssignment(el) ? el.initializer.getText(sf) : "error"
      let fn: ts.Node = p
      while (fn.parent && !ts.isFunctionLike(fn)) fn = fn.parent
      return nodes(fn).some((n) => ts.isIdentifier(n) && n.text === name && n.pos >= p.end)
    }
    // ฟังก์ชันที่คืน builder: ตามจุดที่เรียกฟังก์ชันนั้น
    if (ts.isArrowFunction(p) && p.body === node && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) {
      const name = p.parent.name.text
      const uses = calls(scopeOf(p.parent)).filter((c) => c.expression.getText(sf) === name)
      return uses.length > 0 && uses.every((c) => errorChecked(c, sf, seen))
    }
    const passThrough =
      ts.isPropertyAccessExpression(p) ||
      (ts.isCallExpression(p) && p.expression === node) ||
      ts.isAwaitExpression(p) ||
      ts.isParenthesizedExpression(p) ||
      (ts.isConditionalExpression(p) && p.condition !== node)
    if (!passThrough) return false
    node = p
  }
}
function supabaseWrites(sf: ts.SourceFile): ts.CallExpression[] {
  return calls(sf).filter((c) => {
    const e = c.expression
    return (
      ts.isPropertyAccessExpression(e) &&
      /^(insert|update|upsert|delete)$/.test(e.name.text) &&
      /\.from\(/.test(e.expression.getText(sf))
    )
  })
}
const uncheckedWrites = (sf: ts.SourceFile) => supabaseWrites(sf).filter((c) => !errorChecked(c, sf)).map((c) => at(sf, c))

describe("guard 13: every Supabase write in app checks error (business exempt)", () => {
  it("detects unchecked writes, including next to a checked one", () => {
    const old = parse(
      "w.ts",
      `async function f() {
        await supabase.from("a").insert(x)
        const { data } = await supabase.from("a").update(x).eq("id", 1)
        const { error } = await supabase.from("a").delete()
        if (error) return
        const { error: unused } = await supabase.from("a").upsert(x)
        const q = supabase.from("a").insert(x)
        await q
      }`
    )
    expect(uncheckedWrites(old)).toEqual(["w.ts:2", "w.ts:3", "w.ts:6", "w.ts:7"])
  })
  it("accepts the patterns used in the app", () => {
    const ok = parse(
      "w.ts",
      `async function f() {
        const { error } = c ? await supabase.from("a").update(x) : await supabase.from("a").insert(x)
        if (error) return
        const write = () => c ? supabase.from("a").update(x) : supabase.from("a").insert(x)
        let { error: e2 } = await write()
        if (e2) return
        const insert = supabase.from("a").insert(x)
        const { error: e3 } = b ? await insert.select("id").single() : await insert
        if (e3) return
        let w;
        ({ error: w } = await supabase.from("a").insert(x))
        if (w) return
      }`
    )
    expect(uncheckedWrites(ok)).toEqual([])
  })
  it("app", () => {
    const files = appFiles.filter((f) => !f.startsWith("app/business/")).map(load)
    expect(files.flatMap(supabaseWrites).length).toBeGreaterThan(50)
    expect(files.flatMap(uncheckedWrites)).toEqual([])
  })
})

// ---------- 14. migrations: new tables have RLS + policy ----------
function tablesWithoutRls(sql: string): string[] {
  const code = sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "").replace(/"/g, "")
  const tables = [...code.matchAll(/create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([\w.]+)/gi)].map((m) => m[1])
  return tables.filter((t) => {
    const name = `(?:public\\.)?${t.replace(".", "\\.")}(?![\\w.])`
    const rls = new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${name}\\s+enable\\s+row\\s+level\\s+security`, "i")
    const policy = new RegExp(`create\\s+policy\\s+[\\w]+\\s+on\\s+${name}`, "i")
    return !rls.test(code) || !policy.test(code)
  })
}

describe("guard 14: every table created in a migration has RLS and a policy in the same file", () => {
  it("detects missing RLS, missing policy and commented-out RLS", () => {
    expect(tablesWithoutRls(`create table public.a (id int); -- alter table a enable row level security;`)).toEqual(["a"])
    expect(tablesWithoutRls(`create table if not exists b (id int); alter table b enable row level security;`)).toEqual(["b"])
  })
  it("supabase/migrations", () => {
    const files = walk("supabase/migrations").filter((f) => f.endsWith(".sql"))
    expect(files.filter((f) => /create\s+table/i.test(read(f))).length).toBeGreaterThanOrEqual(4)
    expect(files.flatMap((f) => tablesWithoutRls(read(f)).map((t) => `${f} ${t}`))).toEqual([])
  })
})
