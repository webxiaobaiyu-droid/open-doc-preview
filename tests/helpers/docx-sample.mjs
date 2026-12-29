import { strToU8, zipSync } from 'fflate'

export const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export function docxSample(body, parts = {}) {
  return Buffer.from(
    zipSync({
      ...parts,
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          word +
          '" xmlns:r="' +
          rel +
          '"><w:body>' +
          body +
          '</w:body></w:document>',
      ),
    }),
  )
}
