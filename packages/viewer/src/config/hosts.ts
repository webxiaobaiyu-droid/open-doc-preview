// 部署时按需添加完整的来源（协议、主机及非默认端口），不接受通配符。
// Node 部署命令只校验配置，self 在浏览器加载时解析。
const origin = globalThis.location?.origin ?? 'self'
export const parentOrigins = [origin]
export const publicFileOrigins = [origin]
