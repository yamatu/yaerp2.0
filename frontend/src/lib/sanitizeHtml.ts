const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'svg',
  'math',
  'noscript',
  'template',
  'audio',
  'video',
  'source',
])

const ALLOWED_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'center',
  'code',
  'col',
  'colgroup',
  'dd',
  'del',
  'div',
  'dl',
  'dt',
  'em',
  'font',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'ins',
  'li',
  'mark',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
])

const ALLOWED_ATTRS = new Set([
  'align',
  'alt',
  'bgcolor',
  'border',
  'cellpadding',
  'cellspacing',
  'color',
  'colspan',
  'dir',
  'face',
  'height',
  'href',
  'rel',
  'role',
  'rowspan',
  'size',
  'src',
  'style',
  'target',
  'title',
  'valign',
  'width',
])

const ALLOWED_CSS_PROPS = new Set([
  'background',
  'background-color',
  'border',
  'border-bottom',
  'border-collapse',
  'border-color',
  'border-left',
  'border-radius',
  'border-right',
  'border-spacing',
  'border-style',
  'border-top',
  'border-width',
  'box-sizing',
  'color',
  'display',
  'font',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'height',
  'letter-spacing',
  'line-height',
  'list-style',
  'list-style-type',
  'margin',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-height',
  'max-width',
  'min-height',
  'min-width',
  'object-fit',
  'overflow-wrap',
  'padding',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'table-layout',
  'text-align',
  'text-decoration',
  'text-indent',
  'text-transform',
  'vertical-align',
  'white-space',
  'width',
  'word-break',
  'word-wrap',
])

const SAFE_HREF_RE = /^(?:https?:\/\/|mailto:|tel:|#|\/(?!\/))/i
const SAFE_IMG_SRC_RE = /^(?:https?:\/\/|blob:|\/(?!\/)|data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=\s]+$)/i
const DANGEROUS_CSS_VALUE_RE = /(?:expression\s*\(|javascript:|vbscript:|url\s*\(|@import|behavior\s*:|-moz-binding)/i

function sanitizeStyleAttribute(rawStyle: string): string {
  const safeParts: string[] = []
  for (const decl of rawStyle.split(';')) {
    const colonIdx = decl.indexOf(':')
    if (colonIdx <= 0) continue
    const prop = decl.slice(0, colonIdx).trim().toLowerCase()
    const val = decl.slice(colonIdx + 1).trim()
    if (!prop || !val || !ALLOWED_CSS_PROPS.has(prop)) continue
    if (DANGEROUS_CSS_VALUE_RE.test(val)) continue
    if (prop === 'display' && !/^(?:block|inline|inline-block|table|table-cell|table-row|flex|none)$/i.test(val)) {
      continue
    }
    safeParts.push(`${prop}:${val}`)
  }
  return safeParts.join(';')
}

function sanitizeNode(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return doc.createTextNode(node.textContent || '')
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null
  }
  const el = node as Element
  const tag = el.tagName.toLowerCase()
  if (FORBIDDEN_TAGS.has(tag)) {
    return null
  }

  if (!ALLOWED_TAGS.has(tag)) {
    const fragment = doc.createDocumentFragment()
    for (const child of Array.from(el.childNodes)) {
      const cleanChild = sanitizeNode(child, doc)
      if (cleanChild) fragment.appendChild(cleanChild)
    }
    return fragment
  }

  const cleanEl = doc.createElement(tag)
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase()
    if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) continue
    const value = attr.value.trim()
    if (name === 'href') {
      const normalized = value.replace(/[\u0000-\u0020]+/g, '')
      if (!SAFE_HREF_RE.test(normalized)) continue
      cleanEl.setAttribute('href', value)
      continue
    }
    if (name === 'src') {
      if (tag !== 'img') continue
      const normalized = value.replace(/[\u0000-\u001F]+/g, '')
      if (!SAFE_IMG_SRC_RE.test(normalized)) continue
      cleanEl.setAttribute('src', value)
      continue
    }
    if (name === 'style') {
      const safeStyle = sanitizeStyleAttribute(value)
      if (safeStyle) cleanEl.setAttribute('style', safeStyle)
      continue
    }
    if (name === 'target') {
      if (value === '_blank' || value === '_self') {
        cleanEl.setAttribute('target', value)
      }
      continue
    }
    cleanEl.setAttribute(name, attr.value)
  }

  if (tag === 'a' && cleanEl.getAttribute('target') === '_blank') {
    cleanEl.setAttribute('rel', 'noopener noreferrer')
  }

  for (const child of Array.from(el.childNodes)) {
    const cleanChild = sanitizeNode(child, doc)
    if (cleanChild) cleanEl.appendChild(cleanChild)
  }
  return cleanEl
}

/**
 * Sanitizes untrusted rich HTML (email signatures, pasted HTML, printable mail
 * bodies) using an explicit tag/attribute/URL/CSS allowlist via DOMParser.
 */
export function sanitizeRichHtml(dirty: string): string {
  if (!dirty) return ''
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return dirty
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
  }
  const parser = new DOMParser()
  const parsed = parser.parseFromString(dirty, 'text/html')
  const outDoc = document.implementation.createHTMLDocument('')
  const container = outDoc.createElement('div')
  for (const child of Array.from(parsed.body.childNodes)) {
    const clean = sanitizeNode(child, outDoc)
    if (clean) container.appendChild(clean)
  }
  return container.innerHTML
}
