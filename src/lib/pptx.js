async function inflateRaw(compressed) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress PPTX files. Please use a modern browser or export as PDF.')
  }
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function unzipEntries(buffer) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder('utf-8')
  const entries = new Map()

  let eocdOffset = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid PPTX archive.')

  const totalEntries = view.getUint16(eocdOffset + 10, true)
  let ptr = view.getUint32(eocdOffset + 16, true)

  for (let i = 0; i < totalEntries && ptr + 46 <= bytes.length; i += 1) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break
    const method = view.getUint16(ptr + 10, true)
    const compSize = view.getUint32(ptr + 20, true)
    const nameLen = view.getUint16(ptr + 28, true)
    const extraLen = view.getUint16(ptr + 30, true)
    const commentLen = view.getUint16(ptr + 32, true)
    const localHeaderOffset = view.getUint32(ptr + 42, true)
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen))
    ptr += 46 + nameLen + extraLen + commentLen

    if (!/^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/i.test(name)) continue
    if (localHeaderOffset + 30 > bytes.length) continue

    const localNameLen = view.getUint16(localHeaderOffset + 26, true)
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const slice = bytes.subarray(dataStart, dataStart + compSize)

    let raw
    if (method === 0) raw = slice
    else if (method === 8) raw = await inflateRaw(slice)
    else continue

    entries.set(name, decoder.decode(raw))
  }

  return entries
}

function extractXmlText(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const nodes = doc.getElementsByTagName('a:t')
  const parts = []
  for (let i = 0; i < nodes.length; i += 1) {
    const text = (nodes[i].textContent || '').replace(/\s+/g, ' ').trim()
    if (text) parts.push(text)
  }
  if (parts.length) return parts.join(' ')

  const fallback = []
  const matches = xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)
  for (const m of matches) {
    const t = m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
    if (t) fallback.push(t)
  }
  return fallback.join(' ')
}

export async function extractPptxText(arrayBuffer) {
  const entries = await unzipEntries(arrayBuffer)
  const slideNames = [...entries.keys()]
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0)
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0)
      return na - nb
    })

  if (!slideNames.length) {
    throw new Error('No slides found in this PowerPoint (.pptx) file.')
  }

  const slides = slideNames.map(name => {
    const num = Number(name.match(/slide(\d+)\.xml/i)?.[1] || 0)
    const slideText = extractXmlText(entries.get(name))
    const notesXml = entries.get(`ppt/notesSlides/notesSlide${num}.xml`)
    const notesText = notesXml ? extractXmlText(notesXml) : ''
    const combined = [slideText, notesText ? `Notes: ${notesText}` : ''].filter(Boolean).join('\n')
    return combined ? `Slide ${num}: ${combined}` : ''
  }).filter(Boolean)

  return {
    text: slides.join('\n\n'),
    slidesCount: slideNames.length,
  }
}
