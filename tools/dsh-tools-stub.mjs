// 自测用的 @deepseek-ai/dsh-tools 桩：只提供 defineTool（原样返回 spec）。
// 真宿主里这个包由 DSH 提供；自测不想为此装一份依赖，所以走 loader 映射过来。
export const defineTool = (spec) => spec
export default { defineTool }
