// 从 DESIGN.md 的 YAML 生成 src/styles/tokens.gen.css。运行：pnpm design
// 生成前先做对比度和色差检查，不达标就不生成。
import { writeFileSync } from 'node:fs'
import { checkTokens, readTokens, renderCss, TOKENS_CSS_PATH } from './design-tokens'

const tokens = readTokens()
const failures = checkTokens(tokens)
if (failures.length) {
  console.error('DESIGN.md 的取值没有通过检查，未生成：')
  for (const f of failures) console.error(`  [${f.theme}] ${f.what} = ${f.value.toFixed(2)}，要求 ≥ ${f.min}`)
  process.exit(1)
}
writeFileSync(TOKENS_CSS_PATH, renderCss(tokens))
console.log(`已生成 ${TOKENS_CSS_PATH}`)
