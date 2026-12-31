export const formats = [
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'pdf',
  'csv',
  'txt',
  'json',
  'md',
  'png',
  'jpg',
  'gif',
  'webp',
  'bmp',
  'unknown',
]

export const phases: Record<string, string> = {
  read: '读取',
  parse: '解析',
  layout: '排版',
  decode: '解码',
  paint: '绘制',
}

export const advice: Record<string, string> = {
  INVALID_DOCUMENT: '检查文件是否完整、扩展名是否与内容一致，并在本地确认原件能否正常打开。',
  INVALID_ARGUMENT: '核对预览调用的参数类型、文档标识和选项。',
  INVALID_URL: '检查文档地址的格式及协议，并核对部署端的来源限制。',
  UNSUPPORTED_FORMAT: '检查文件类型是否在预览支持范围内，必要时转换为受支持的格式。',
  FILE_TOO_LARGE: '对照部署配置，确认该格式的文件大小和解压容量是否超过限制。',
  EMPTY_RESPONSE: '检查文件服务返回的正文是否为空，并确认文件大小。',
  AUTH_FAILED: '确认访问权限、登录状态及下载链接的有效期。',
  HTTP_ERROR: '核对文件服务返回的状态码，检查资源是否存在及反向代理是否正常。',
  NETWORK_ERROR: '检查网络连通性、文件服务的跨域配置和 HTTPS 证书。',
  TIMEOUT: '检查网络延迟、文件大小及设备负载，结合失败阶段定位耗时环节。',
  PASSWORD_REQUIRED: '确认文件是否加密。请有权访问的人员在本地解密后再次预览。',
  DOM_PARSER_REQUIRED: '确认浏览器或 WebView 支持 DOMParser，并核对运行环境。',
}

export function phaseLabel(name: string) {
  return phases[name] ?? name
}

export function formatLabel(name: string) {
  return !name || name === 'unknown' ? '未识别' : name.toUpperCase()
}
