// 自测用的 ESM resolve 钩子：把 @deepseek-ai/dsh-tools 指到同目录的桩。
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@deepseek-ai/dsh-tools') {
    return { url: new URL('./dsh-tools-stub.mjs', import.meta.url).href, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
