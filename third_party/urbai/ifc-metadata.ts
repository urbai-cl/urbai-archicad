/** Lightweight STEP metadata reader. Geometry is deliberately never parsed. */
export interface IfcAddress {
  id: string
  address: string
  lines: string[]
  town: string
  country: string
  hasAddressDetails: boolean
}
export interface IfcLocation {
  id: string
  name: string
  latitude: number
  longitude: number
}
export interface IfcProjectMetadata {
  id: string
  name: string
  longName: string
  type: string
  addresses: IfcAddress[]
  locations: IfcLocation[]
}
export interface IfcMetadata {
  projects: IfcProjectMetadata[]
}

// Split STEP records/arguments without treating quoted punctuation as delimiters.
function* splitStep(text: string, delimiter: string): Generator<string> {
  let start = 0,
    quoted = false,
    depth = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === "'") {
      if (quoted && text[i + 1] === "'") {
        i++
        continue
      }
      quoted = !quoted
    }
    if (quoted) continue
    if (delimiter === ",") {
      if (char === "(") depth++
      if (char === ")") depth--
    }
    if (char === delimiter && depth === 0) {
      yield text.slice(start, i).trim()
      start = i + 1
    }
  }
  if (quoted || depth !== 0) throw new Error("El archivo contiene datos STEP incompletos.")
  if (text.slice(start).trim()) yield text.slice(start).trim()
}

function withoutComments(text: string): string {
  const chunks: string[] = []
  let quoted = false,
    start = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "'") {
      if (quoted && text[i + 1] === "'") {
        i++
        continue
      }
      quoted = !quoted
    }
    if (!quoted && text[i] === "/" && text[i + 1] === "*") {
      chunks.push(text.slice(start, i), " ")
      const end = text.indexOf("*/", i + 2)
      if (end < 0) throw new Error("El archivo contiene un comentario incompleto.")
      i = end + 1
      start = i + 1
    }
  }
  chunks.push(text.slice(start))
  return chunks.join("")
}

function stepString(raw = ""): string {
  if (!raw.startsWith("'") || !raw.endsWith("'")) return ""
  const text = raw.slice(1, -1).replace(/''/g, "'")
  let result = "",
    page = "iso-8859-1"
  for (let i = 0; i < text.length; ) {
    if (text[i] !== "\\") {
      result += text[i++]
      continue
    }
    const rest = text.slice(i)
    if (rest.startsWith("\\\\")) {
      result += "\\"
      i += 2
      continue
    }
    const unicode = /^\\X([24])\\([0-9a-f]+)\\X0\\/i.exec(rest)
    if (unicode) {
      const width = Number(unicode[1]) * 2,
        hex = unicode[2]
      if (hex.length % width) return ""
      for (let j = 0; j < hex.length; j += width) {
        const code = parseInt(hex.slice(j, j + width), 16)
        if (code > 0x10ffff) return ""
        result += width === 4 ? String.fromCharCode(code) : String.fromCodePoint(code)
      }
      i += unicode[0].length
      continue
    }
    const alphabet = /^\\P([A-I])\\/.exec(rest)
    if (alphabet) {
      page = `iso-8859-${alphabet[1].charCodeAt(0) - 64}`
      i += 4
      continue
    }
    const byte = /^\\X\\([0-9a-f]{2})/i.exec(rest)
    const shifted = rest.startsWith("\\S\\") && rest.length > 3
    if (byte || shifted) {
      const code = byte ? parseInt(byte[1], 16) : rest.charCodeAt(3) + 128
      try {
        result += new TextDecoder(page, { fatal: true }).decode(new Uint8Array([code]))
      } catch {
        return ""
      }
      i += byte ? byte[0].length : 4
      continue
    }
    // Unsupported escapes must not produce an apparently valid catalog match.
    return ""
  }
  return result.trim()
}
const ref = (value = "") => (/^#\d+$/.test(value) ? value : "")
const list = (value = "") =>
  value.startsWith("(") && value.endsWith(")") ? [...splitStep(value.slice(1, -1), ",")] : []

/** IFC compound angles use signed degrees/minutes/seconds and optional millionth-seconds. */
export function ifcAngleToDegrees(raw: string, limit: 90 | 180): number | null {
  const parts = list(raw)
  if ((parts.length !== 3 && parts.length !== 4) || parts.some((part) => !/^[+-]?\d+$/.test(part)))
    return null
  const values = parts.map(Number)
  if (values.some((value) => !Number.isSafeInteger(value))) return null
  const [degrees, minutes, seconds, millionths = 0] = values
  if (Math.abs(minutes) >= 60 || Math.abs(seconds) >= 60 || Math.abs(millionths) >= 1_000_000)
    return null
  if (values.some((value) => value < 0) && values.some((value) => value > 0)) return null
  const decimal = degrees + minutes / 60 + seconds / 3600 + millionths / 3_600_000_000
  return Math.abs(decimal) <= limit ? decimal : null
}

export function readIfcMetadata(source: string): IfcMetadata {
  const text = withoutComments(source)
  if (
    !/^\s*ISO-10303-21\s*;/i.test(text) ||
    !/FILE_SCHEMA\s*\(\s*\(\s*'IFC(?:2X3|4)[^']*'/i.test(text)
  ) {
    throw new Error("No se reconoció un archivo IFC2X3 o IFC4 en formato STEP.")
  }
  const projects: IfcProjectMetadata[] = [],
    addresses = new Map<string, IfcAddress>()
  const locations = new Map<string, IfcLocation>()
  const spatial = new Map<string, string>(),
    children = new Map<string, string[]>()
  for (const record of splitStep(text, ";")) {
    const match =
      /^\s*(#\d+)\s*=\s*(IFCPROJECT|IFCPOSTALADDRESS|IFCBUILDING|IFCSITE|IFCRELAGGREGATES)\s*\(([\s\S]*)\)\s*$/i.exec(
        record,
      )
    if (!match) continue
    const [, id, entity, body] = match,
      args = [...splitStep(body, ",")]
    switch (entity.toUpperCase()) {
      case "IFCPROJECT":
        projects.push({
          id,
          name: stepString(args[2]) || stepString(args[5]),
          longName: stepString(args[5]),
          type: stepString(args[4]),
          addresses: [],
          locations: [],
        })
        break
      case "IFCPOSTALADDRESS": {
        const town = stepString(args[6]),
          country = stepString(args[9])
        const postalBox = stepString(args[5])
        const parts = [
          ...list(args[4]).map(stepString),
          stepString(args[3]),
          postalBox ? `Casilla ${postalBox}` : "",
          town,
          stepString(args[7]),
          stepString(args[8]),
          country,
        ].filter(Boolean)
        addresses.set(id, {
          id,
          address: [...new Set(parts)].join(", "),
          lines: list(args[4]).map(stepString).filter(Boolean),
          town,
          country,
          hasAddressDetails: list(args[4])
            .map(stepString)
            .some((line) => !!line && line !== town),
        })
        break
      }
      case "IFCBUILDING":
        spatial.set(id, ref(args[11]))
        break
      case "IFCSITE": {
        spatial.set(id, ref(args[13]))
        const latitude = ifcAngleToDegrees(args[9] || "$", 90)
        const longitude = ifcAngleToDegrees(args[10] || "$", 180)
        if (latitude !== null && longitude !== null) {
          locations.set(id, { id, name: stepString(args[2]), latitude, longitude })
        }
        break
      }
      case "IFCRELAGGREGATES": {
        const parent = ref(args[4])
        children.set(parent, [
          ...(children.get(parent) || []),
          ...list(args[5]).map(ref).filter(Boolean),
        ])
        break
      }
    }
  }
  for (const project of projects) {
    const visited = new Set<string>(),
      queue = [project.id],
      unique = new Set<string>()
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]
      if (visited.has(id)) continue
      visited.add(id)
      const location = locations.get(id)
      if (location) project.locations.push(location)
      const address = addresses.get(spatial.get(id) || "")
      if (address?.address && !unique.has(address.address)) {
        project.addresses.push(address)
        unique.add(address.address)
      }
      for (const child of children.get(id) || []) if (!visited.has(child)) queue.push(child)
    }
  }
  return { projects }
}

export function matchIfcOption(
  value: string,
  options: { value: string | number; label: string }[],
): string {
  const normalize = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase()
  if (!value.trim()) return ""
  const matches = options.filter((option) => normalize(option.label) === normalize(value))
  return matches.length === 1 ? String(matches[0].value) : ""
}
export function matchIfcCommune(
  address: IfcAddress | undefined,
  options: { value: string | number; label: string }[],
): string {
  if (!address || (address.country && !/^(chile|cl|chl)$/i.test(address.country.trim()))) return ""
  return matchIfcOption(address.town.replace(/^comuna\s+de\s+/i, ""), options)
}
