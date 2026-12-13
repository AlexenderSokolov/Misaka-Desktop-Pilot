import { compileFromFile } from 'json-schema-to-typescript'
import { readFileSync, writeFileSync } from 'node:fs'
const dest = 'packages/client/src/generated.ts'
const types = await compileFromFile('packages/client/contracts/v1/schema.json', {
  additionalProperties: false,
  style: { singleQuote: true, semi: false },
})
if (process.argv.includes('--check')) {
  if (readFileSync(dest, 'utf8').replaceAll('\r\n', '\n') !== types)
    throw Error('API 类型与 schema 不符，请更新生成文件')
} else writeFileSync(dest, types)
