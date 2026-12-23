// 命令表：CLI 命令 ↔ HTTP 路由的对照（来自 CliApp 的 entries，与 help 同源）。
export async function commandTable() {
  const { cliApp } = await import('../../runtime/cli.js');
  return cliApp.entries;
}
