/** Cobro fijo al iniciar el análisis (ver docs/BIM_INTEGRATION.md: usage y reembolso parcial futuro). */
export const ANALYSIS_CREDITS = 8
export const METRICS_VERSION = 1
// Subirla reclasifica los análisis completados con sus medidas y límites guardados, sin volver a llamar al agente ni cobrar.
export const EVALUATION_VERSION = 8

export type ComplianceStatus = "complies" | "fails" | "needs_review" | "not_verifiable" | "not_applicable"
export const STATUS_ORDER: ComplianceStatus[] = ["fails", "needs_review", "not_verifiable", "complies", "not_applicable"]
export const STATUS_LABELS: Record<ComplianceStatus, string> = {
  complies: "Cumple", fails: "No cumple", needs_review: "Revisar", not_verifiable: "Sin antecedentes", not_applicable: "No aplica",
}

interface Reading {
  value: number
  source?: "geometry" | "declared"
  declared_value?: number
  geometry_value?: number
}
export interface Measure {
  partial?: boolean
  value: number; unit: string; source: "declared" | "geometry" | "user"; approximate: boolean; note?: string
  // Reads the value in words when a bare number says little (e.g. "0 de 6 locales habitables sin ventana al exterior").
  label?: string
  element?: ElementRef
  instances?: (ElementRef & Reading)[]
}
export interface ElementRef { type: string; guid: string; name: string | null; storey: string | null }
/** Elemento del modelo que no cumple o requiere revisión dentro de una observación. */
export interface Instance { calculation?: string; global_id: string; type: string; location: string | null; detected: string; difference: string | null; status: "fails" | "needs_review" }
export interface Metrics { metrics_version: number; failed?: boolean; [key: string]: unknown }
export interface Citation { id: string; article: string; quote: string; file_id?: string | null; label?: string | null; title?: string | null; vector_store_id?: string | null }
export interface Limit {
  check_id: string; status: "found" | "not_found" | "not_applicable"; comparator: "max" | "min" | "text"
  value: number | null; unit: string | null; condition: string | null; needs_review: boolean; citation_ids: string[]
  lower_bound?: number
}
export interface PredialInput { rol: string; destino: string | null; sup_terreno: number | null; sup_construida: number | null; source: string | null }
export interface AnalysisInputs { site_area?: number | null; destination?: string | null; outside_prc?: boolean; profile?: Profile; predial?: PredialInput | null }
export interface CheckResult {
  check_id: string; label: string; group: "prc" | "oguc"; status: ComplianceStatus
  measured: Measure | null; limit: Pick<Limit, "comparator" | "value" | "unit" | "condition"> | null
  citation_ids: string[]; reason: string | null
  instances?: (ElementRef & Reading & { comparedTo?: number; status: "fails" | "needs_review" })[]
}
type Sources = { vs_ids: string[]; file_names: string[] }
export const STEPS = ["Medidas del modelo", "Zona y normas aplicables", "Límites del PRC", "Límites de la OGUC", "Comparación con los límites", "Resumen del análisis"]
export interface Analysis {
  id: string; project_id: string; user_id: string; model_version_id: string; run_id: string
  status: "running" | "completed" | "failed"; step: number; lease_until: string | null; credits: number; refunded_at: string | null
  inputs: AnalysisInputs & { commune_id?: number; version?: number; filename?: string; evaluation?: number; zone?: string | null; prc?: Sources | null; oguc?: Sources | null; project_type?: string | null
    profile?: Profile; inventory?: { source: string; version: string; reviewed: boolean; titles: Record<string, string>; chapters: Record<string, string>; subjects: Record<string, string> } }
  metrics: Metrics | null; limits: { limits: Limit[]; citations: Citation[] } | null
  // Analyses made before the normative inventory stored CheckResult[]; the UI asks to run them again.
  results: Observation[] | null; counts: Record<ComplianceStatus, number> | null
  progress: { step: number; label: string; status: "done" | "skipped"; text: string }[]
  usage: Record<string, unknown> & { failures?: number }; error_code: string | null; created_at: string; completed_at: string | null
}
export interface StartInfo {
  credits: number; remaining: number; can_start: boolean; reason: string | null
  version: { id: string; version: number; filename: string } | null; site_area: number | null; site_area_source?: "ifc" | "sii" | null
  destination: string | null; destination_source: DestinationSource | null
  zone: { outside_prc: boolean; prc_available: boolean; zone: string | null } | null
  checks: { id: string; label: string; group: "prc" | "oguc" }[]
  inventory: { version: string; rules: number; reviewed: boolean }
  analysis: Analysis | null; outdated: boolean
}
export const COMPLIANCE_ERRORS: Record<string, string> = {
  MODEL_NOT_READY: "El modelo todavía no está listo para analizarse.",
  METRICS_MISSING: "Este modelo se procesó antes del análisis normativo. Vuelve a cargar el IFC para analizarlo.",
  ANALYSIS_RUNNING: "Ya hay un análisis en curso para este proyecto.",
  INSUFFICIENT_CREDITS: "No tienes consultas suficientes para este análisis.",
  INVALID_SITE_AREA: "Ingresa una superficie del predio válida, en m².",
  INVALID_DESTINATION: "Selecciona un destino de la OGUC.",
  ANALYSIS_NOT_FOUND: "No encontramos este análisis.",
  COMPLIANCE_NOT_CONFIGURED: "El análisis normativo todavía no está disponible.",
}
type Measured = Measure | { missing: string }
export interface CheckDef {
  id: string; label: string; group: "prc" | "oguc"; unit: string; question: string
  measure: (metrics: Metrics, inputs: AnalysisInputs) => Measured
  // The measured value is a proxy (e.g. narrowest door of the whole model): failing needs a professional look.
  reviewIfFails?: string
  // Stricter values in the condition cover particular cases checked elsewhere (a turn): they become this note.
  stricterNote?: string
  // Requirements that only apply in some cases decide it from the model: null when it applies, otherwise the status and why.
  applies?: (metrics: Metrics, inputs: AnalysisInputs) => { status: ComplianceStatus; reason: string } | null
  // It applies and the model must show it: a missing measure or limit is "Revisar", not "Sin antecedentes".
  alertIfMissing?: boolean
  requiredText?: (value: number) => string
  // A count of failing elements is only ever a maximum, whatever comparator the extractor returns.
  comparator?: "max"
  // OGUC provision it evaluates: the first inventory item of that article whose parameter matches.
  oguc?: { article: string; match: RegExp }
}

const metric = (metrics: Metrics, key: string, missing: string): Measured => {
  const value = metrics[key] as Measure | null | undefined
  return value && typeof value.value === "number" ? value : { missing }
}
const siteArea = (metrics: Metrics, inputs: AnalysisInputs): Measure | null =>
  inputs.site_area && inputs.site_area > 0 ? { value: inputs.site_area, unit: "m2", source: "user", approximate: false }
    : (metrics.site_area as Measure | null | undefined) ?? null
const ratio = (metrics: Metrics, inputs: AnalysisInputs, key: string, label: string): Measured => {
  const area = metric(metrics, key, `El modelo no permite medir la ${label}.`)
  if ("missing" in area) return area
  const site = siteArea(metrics, inputs)
  if (!site) return { missing: "Falta la superficie del predio. Ingrésala al iniciar el análisis." }
  return { value: area.value / site.value, unit: "coef", source: area.source === "declared" && site.source !== "geometry" ? "declared" : "geometry",
    approximate: area.approximate || site.approximate, note: `${fmt(area.value)} m² / ${fmt(site.value)} m² de predio` }
}

const reprocess = (what: string) => ({ missing: `El modelo se procesó antes de que Urbai midiera ${what}. Sube de nuevo el IFC para comprobarlo.` })
// Same set as HABITABLE in urbai-bim (OGUC 1.1.2 "local habitable").
const HABITABLE_USES = ["dormitorio", "estar", "oficina", "aula"]
const spaceUses = (m: Metrics) => m.space_uses as Record<string, { count: number }> | undefined

function turnApplies(m: Metrics, inputs: AnalysisInputs) {
  if (!m.min_corridor_width) return { status: "not_verifiable" as const, reason: "El modelo no tiene recintos de circulación con geometría." }
  const turns = m.corridor_turns as number | null | undefined
  if (turns === undefined) return null
  if (!turns) return { status: "not_applicable" as const, reason: "Ningún pasillo del modelo cambia de dirección: no se exige espacio de giro." }
  const signals = m.accessibility as { declared_accessible?: number; named?: number } | undefined
  if ((signals?.declared_accessible ?? 0) + (signals?.named ?? 0) > 0 || inputs.profile?.conditions.uso_publico) return null
  return { status: "needs_review" as const, reason: `${turns === 1 ? "Un pasillo cambia" : `${turns} pasillos cambian`} de dirección y el modelo no indica si el proyecto debe ser accesible (HandicapAccessible o recintos con "accesible" en el nombre). Si debe serlo, el giro tiene que cumplir el valor del documento.` }
}

function bedroomsApply(m: Metrics) {
  const uses = spaceUses(m)
  if (!uses || !Object.keys(uses).length) return { status: "not_verifiable" as const, reason: "El modelo no tiene recintos (IfcSpace)." }
  if (!Object.keys(uses).some(u => u !== "sin_uso")) return { status: "needs_review" as const, reason: "El modelo no identifica los dormitorios por el nombre de sus recintos; confirma en planos la distancia libre frente a sus ventanas." }
  return uses.dormitorio?.count ? null : { status: "not_applicable" as const, reason: "El modelo no tiene dormitorios." }
}

// Agregar un punto nuevo es agregar una entrada. Ningún valor normativo vive aquí: los límites vienen de los documentos.
export const CHECKS: CheckDef[] = [
  { id: "max_height", label: "Altura máxima de edificación", group: "prc", unit: "m",
    question: "¿Cuál es la altura máxima de edificación permitida, en metros?",
    measure: m => metric(m, "height_above_ground", "El modelo no permite medir la altura del edificio.") },
  { id: "max_storeys", label: "Número máximo de pisos", group: "prc", unit: "pisos",
    question: "¿Cuál es el número máximo de pisos permitido?",
    measure: m => metric(m, "storeys_above_ground", "El modelo no tiene pisos (IfcBuildingStorey) sobre terreno.") },
  { id: "constructibility", label: "Coeficiente de constructibilidad", group: "prc", unit: "coef",
    question: "¿Cuál es el coeficiente de constructibilidad máximo? Exprésalo como número (p. ej. 1.6).",
    measure: (m, i) => ratio(m, i, "built_area_above_ground", "superficie construida sobre terreno") },
  { id: "ground_occupation", label: "Coeficiente de ocupación de suelo", group: "prc", unit: "coef",
    question: "¿Cuál es el coeficiente de ocupación de suelo máximo? Exprésalo como fracción (p. ej. 0.6).",
    measure: (m, i) => ratio(m, i, "footprint_area", "huella del edificio") },
  { id: "setback", label: "Distanciamiento y antejardín", group: "prc", unit: "m",
    question: "¿Cuál es la distancia mínima exigida entre la edificación y los deslindes o la línea oficial (distanciamiento o antejardín), en metros? Si son distintos, informa el mayor y explica en condition.",
    measure: m => metric(m, "min_setback_to_site", "El IFC no trae el polígono del predio (IfcSite) que rodee al edificio."),
    reviewIfFails: "Se midió la distancia al borde más cercano del predio; antejardín y distanciamiento se miden a líneas distintas." },
  { id: "parking", label: "Estacionamientos mínimos", group: "prc", unit: "estacionamientos",
    question: "¿Cuál es la cantidad mínima de estacionamientos exigida para este proyecto?",
    measure: m => metric(m, "parking_spaces", "El modelo no tiene recintos de estacionamiento (IfcSpace PARKING).") },
  { id: "min_clear_height", label: "Altura libre mínima de recintos", group: "oguc", unit: "m",
    question: "¿Cuál es la altura libre mínima de piso a cielo exigida para recintos habitables, en metros?",
    measure: m => metric(m, "min_space_clear_height", "El modelo no tiene recintos (IfcSpace) con altura."), oguc: { article: "4.1.1", match: /piso a cielo/i },
    reviewIfFails: "Se midió el recinto más bajo del modelo; la exigencia puede no aplicar a recintos no habitables." },
  { id: "beam_clear_height", label: "Altura libre bajo vigas e instalaciones", group: "oguc", unit: "m",
    question: "¿Cuál es la altura libre mínima bajo vigas, pasadas de vigas o instalaciones horizontales en recintos habitables, en metros?",
    applies: m => m.min_space_clear_height ? null : { status: "not_verifiable", reason: "El modelo no tiene recintos (IfcSpace) con altura." },
    measure: m => m.obstructions_modelled === undefined ? reprocess("las vigas e instalaciones")
      : m.obstructions_modelled === 0 ? { missing: "El modelo no tiene vigas ni instalaciones horizontales (IfcBeam, IfcMember, IfcFlowSegment). Si el proyecto las tiene, confirma en planos la altura libre bajo ellas." }
      : metric(m, "min_clear_height_under_obstructions", "No se pudo medir la altura libre bajo las vigas o instalaciones del modelo."),
    alertIfMissing: true, oguc: { article: "4.1.1", match: /piso a cielo/i } },
  { id: "stair_riser", label: "Altura máxima de contrahuella", group: "oguc", unit: "m",
    question: "¿Cuál es la altura máxima de la contrahuella (grada) de escaleras, en metros?",
    measure: m => metric(m, "max_riser_height", "El modelo no declara la contrahuella de sus escaleras."), oguc: { article: "4.2.11", match: /contrahuella/i } },
  { id: "stair_tread", label: "Huella mínima de escalera", group: "oguc", unit: "m",
    question: "¿Cuál es la huella mínima de las escaleras, en metros?",
    measure: m => metric(m, "min_tread_length", "El modelo no declara la huella de sus escaleras."), oguc: { article: "4.2.11", match: /\bhuella/i } },
  { id: "door_width", label: "Ancho mínimo de puertas accesibles", group: "oguc", unit: "m",
    question: "¿Cuál es el ancho libre mínimo de las puertas en la ruta accesible, en metros?",
    measure: m => metric(m, "min_door_width", "El modelo no declara el ancho de sus puertas."), oguc: { article: "4.1.7", match: /puerta/i },
    reviewIfFails: "Se midió la puerta más angosta del modelo; la exigencia aplica a la ruta accesible." },
  { id: "habitable_window", label: "Locales habitables sin ventana al exterior", group: "oguc", unit: "u",
    question: "¿Cuántos locales habitables pueden no tener una ventana al exterior? Responde 0 si todos deben tenerla.",
    measure: m => {
      const r = metric(m, "habitable_without_window", "El modelo no tiene recintos habitables reconocibles o no tiene ventanas (IfcWindow).")
      if ("missing" in r) return r
      const total = HABITABLE_USES.reduce((n, u) => n + (spaceUses(m)?.[u]?.count ?? 0), 0)
      return { ...r, label: `${fmt(r.value)}${total ? ` de ${total}` : ""} locales habitables sin ventana al exterior` }
    },
    comparator: "max",
    requiredText: v => v === 0 ? "todos los locales habitables con ventana al exterior" : `máximo ${fmt(v)} locales habitables sin ventana`,
    oguc: { article: "4.1.2", match: /ventana/i },
    reviewIfFails: "Las ventanas se asociaron a los recintos en el modelo; confirma en planos y revisa las excepciones del artículo (ventanas fijas con ductos)." },
  { id: "bedroom_window_clearance", label: "Distancia libre frente a la ventana en dormitorios", group: "oguc", unit: "m",
    question: "¿Cuál es la distancia libre mínima exigida en dormitorios, medida perpendicular a la ventana, en metros?",
    applies: bedroomsApply,
    measure: m => !("min_bedroom_width" in m) ? reprocess("la planta de los dormitorios") : metric(m, "min_bedroom_width", "Los dormitorios del modelo no tienen geometría en planta."),
    alertIfMissing: true, oguc: { article: "4.1.2", match: /ventana/i },
    reviewIfFails: "Se midió el lado menor del dormitorio; si la ventana está en el lado mayor, confirma en planos la distancia libre frente a ella." },
  { id: "corridor_width", label: "Ancho mínimo de pasillos", group: "oguc", unit: "m",
    question: "¿Cuál es el ancho libre mínimo de los pasillos que forman parte de una vía de evacuación, en metros?",
    measure: m => metric(m, "min_corridor_width", "El modelo no tiene recintos de circulación con geometría."), oguc: { article: "4.2.18", match: /pasillo/i },
    reviewIfFails: "Se midió el recinto de circulación más angosto con su rectángulo envolvente; confirma el ancho libre en planos.",
    stricterNote: "Corresponden al giro de silla de ruedas en los cambios de dirección, que se evalúa aparte." },
  { id: "corridor_turn", label: "Espacio de giro en pasillos con cambio de dirección", group: "oguc", unit: "m",
    question: "¿Cuál es el diámetro mínimo del espacio de giro para silla de ruedas en pasillos que cambian de dirección, en metros?",
    applies: turnApplies,
    measure: m => m.corridor_turns === undefined ? reprocess("los cambios de dirección de los pasillos")
      : metric(m, "min_corridor_turn_space", "No se pudo medir el espacio de giro de los pasillos."),
    alertIfMissing: true, oguc: { article: "4.2.18", match: /pasillo/i } },
  { id: "railing_height", label: "Altura mínima de barandas", group: "oguc", unit: "m",
    question: "¿Cuál es la altura mínima de las barandas o antepechos de protección en desniveles de más de 1 m, en metros?",
    measure: m => metric(m, "min_railing_height", "El modelo no declara la altura de sus barandas (Pset_RailingCommon)."), oguc: { article: "4.2.7", match: /baranda/i } },
  { id: "ramp_slope", label: "Pendiente máxima de rampas", group: "oguc", unit: "%",
    question: "¿Cuál es la pendiente máxima de las rampas que forman parte de una vía de evacuación, en porcentaje?",
    measure: m => metric(m, "max_ramp_slope", "El modelo no declara la pendiente de sus rampas."), oguc: { article: "4.2.20", match: /pendiente/i } },
  { id: "wall_u", label: "Transmitancia térmica de muros perimetrales", group: "oguc", unit: "W/m2K",
    question: "¿Cuál es la transmitancia térmica U máxima de los muros perimetrales, en W/m²K? Si depende de la zona térmica, explícalo en condition.",
    measure: m => metric(m, "max_wall_u", "El modelo no declara la transmitancia térmica de sus muros exteriores."), oguc: { article: "4.1.10", match: /muro/i } },
  { id: "roof_u", label: "Transmitancia térmica de techumbre", group: "oguc", unit: "W/m2K",
    question: "¿Cuál es la transmitancia térmica U máxima del complejo de techumbre, en W/m²K? Si depende de la zona térmica, explícalo en condition.",
    measure: m => metric(m, "max_roof_u", "El modelo no declara la transmitancia térmica de su techumbre."), oguc: { article: "4.1.10", match: /techumbre/i } },
]

/** Parámetros del instrumento territorial que no se miden en el modelo: se extraen junto al PRC solo para informarlos (tabla IPT del informe). */
export const IPT_FIELDS: { id: string; label: string; unit: string | null; question: string }[] = [
  { id: "ipt_land_use", label: "Uso de suelo permitido", unit: null,
    question: "¿Qué usos de suelo están permitidos y cuáles prohibidos en la zona? Resume en condition, con comparator text." },
  { id: "ipt_min_lot", label: "Superficie predial mínima", unit: "m2", question: "¿Cuál es la superficie predial mínima, en m²?" },
  { id: "ipt_density", label: "Densidad máxima", unit: "hab/ha", question: "¿Cuál es la densidad bruta máxima, en habitantes por hectárea? Si se expresa en viviendas por hectárea, explícalo en condition." },
  { id: "ipt_grouping", label: "Sistema de agrupamiento", unit: null,
    question: "¿Qué sistemas de agrupamiento se permiten (aislado, pareado, continuo)? Responde en condition, con comparator text." },
  { id: "ipt_rasante", label: "Rasante", unit: "°", question: "¿Cuál es el ángulo de rasante exigido, en grados? Si se remite a la OGUC, indícalo en condition." },
  { id: "ipt_adosamiento", label: "Adosamientos", unit: null,
    question: "¿Se permiten adosamientos y en qué condiciones? Responde en condition, con comparator text." },
  { id: "ipt_front_yard", label: "Antejardín", unit: "m", question: "¿Cuál es la profundidad mínima de antejardín, en metros?" },
  { id: "ipt_fences", label: "Cierros", unit: null,
    question: "¿Qué altura, transparencia o materialidad se exige a los cierros o muros medianeros? Responde en condition, con comparator text." },
  { id: "ipt_special", label: "Áreas de riesgo, protección y condiciones especiales", unit: null,
    question: "¿La zona está afecta a áreas de riesgo, áreas de protección (patrimonial, ambiental, de recursos), franjas no edificables, afectaciones de utilidad pública u otras condiciones especiales? Descríbelas en condition, con comparator text." },
]

const UNITS: Record<string, string[]> = {
  m: ["m", "mt", "mts", "metro", "metros"], pisos: ["pisos", "piso", "u"], coef: ["coef", "coeficiente", "fraccion", "fracción", "", "-"],
  estacionamientos: ["estacionamientos", "estacionamiento", "u", "unidades"], u: ["u", "", "unidades", "locales", "recintos"],
  "%": ["%", "porcentaje", "por ciento"], "W/m2K": ["w/m2k", "w/m²k", "w/(m2k)", "w/(m²k)", "w/m2·k", "w/m²·k", "w/m2 k", "w/m² k"],
}
const sameUnit = (expected: string, actual: string | null) => (UNITS[expected] ?? [expected]).includes((actual ?? "").trim().toLowerCase())

// The destination-specific search can miss the general evacuation rule. Only
// fill missing limits from an unambiguous inventory row, preserving its citation.
export function evacuationLimits(part: { limits: Limit[]; citations: Citation[] }, inventory: Inventory, offset: number) {
  const rule = inventory.rules.find(r => r.id === "oguc-4.2.11-2" && r.kind === "requirement" && r.article === "4.2.11")
  const match = rule?.parameter.match(/^Peldaños: huella ≥(0,\d+) m, contrahuella (0,\d+)-(0,\d+) m en vías de evacuación\.$/)
  if (!rule || !match) return part
  const [going, low, high] = match.slice(1).map(v => Number(v.replace(",", ".")))
  if (!(going > 0 && low > 0 && high > low)) return part
  const id = `S${offset + part.citations.length + 1}`
  let used = false
  const limits = part.limits.map((limit): Limit => {
    if (limit.status !== "not_found" || !["stair_riser", "stair_tread"].includes(limit.check_id)) return limit
    used = true
    const rise = limit.check_id === "stair_riser"
    return { ...limit, status: "found", comparator: rise ? "max" : "min", value: rise ? high : going,
      ...(rise ? { lower_bound: low } : {}), unit: "m", citation_ids: [id], needs_review: false,
      condition: "Regla general del inventario para peldaños en vías de evacuación. Confirmar en planos la función del tramo y las exigencias particulares." }
  })
  if (!used) return part
  const citation = { id, article: "Art. 4.2.11, numeral 2", quote: rule.parameter, label: `Inventario ${inventory.source} ${inventory.version}` }
  return { limits, citations: [...part.citations, citation] }
}

// One hundredth of a micrometre, for floating point noise only. No construction allowance.
const numericNoise = (unit: string) => unit === "m" ? 1e-8 : 0
const conflict = (v: Reading) => v.declared_value != null || v.geometry_value != null
const isStep = (id: string) => id === "stair_riser" || id === "stair_tread"
const digits = (unit: string) => unit === "m" || unit === "coef" ? 3 : unit === "%" ? 1 : 2
const decimal = (value: number, places: number) => value.toLocaleString("es-CL", { maximumFractionDigits: places })
const mm = (metres: number) => decimal(metres * 1000, 1) + " mm"
const reading = (id: string, value: number, unit: string) => isStep(id) ? mm(value) : withUnit(value, unit)
const rawUnit = (v: number, unit: string) => String(v).replace(".", ",") + (UNIT_LABEL[unit] ?? " " + unit)
const calculation = (id: string, value: number, unit: string, limit?: number | null) => {
  const raw = rawUnit(value, unit)
  const detail = isStep(id) ? decimal(value * 1000, 6) + " mm · " + raw : raw
  return limit == null ? detail : detail + " · Límite " + rawUnit(limit, unit)
}

// Internal review triggers for estimates only. They never change the comparison limit.
// Units are metres, absolute coefficient units and percentage points, respectively.
const reviewBands: Partial<Record<string, number>> = {
  stair_riser: .001, stair_tread: .001, railing_height: .005,
  min_clear_height: .01, beam_clear_height: .01, max_height: .01,
  setback: .02, corridor_width: .02, corridor_turn: .02, bedroom_window_clearance: .02,
  constructibility: .005, ground_occupation: .005, ramp_slope: .1,
}
function reviewBand(id: string, m: Measure) {
  if (!m.approximate || m.source === "user") return 0
  return reviewBands[id] ?? 0
}

export function classify(check: CheckDef, measured: Measured, limit: Limit | undefined, inputs: AnalysisInputs = {}): CheckResult {
  const base = { check_id: check.id, label: check.label, group: check.group, citation_ids: limit?.citation_ids ?? [],
    measured: "missing" in measured ? null : measured,
    limit: limit && limit.status === "found" ? { comparator: limit.comparator, value: limit.value, unit: limit.unit, condition: limit.condition } : null }
  const result = (status: ComplianceStatus, reason: string | null = null): CheckResult => ({ ...base, status, reason })
  if (check.group === "prc" && inputs.outside_prc) return result("not_verifiable",
    "El predio está fuera del Plan Regulador Comunal: este parámetro puede fijarlo un plan intercomunal, metropolitano u otro instrumento que no está cargado en el proyecto.")
  if (limit?.status === "not_applicable") return result("not_applicable", limit.condition)
  if (limit?.status === "not_found") return result("not_verifiable", limit.condition || "Los documentos del proyecto no fijan este límite.")
  if ("missing" in measured) return result(check.alertIfMissing ? "needs_review" : "not_verifiable", measured.missing)
  if (!limit) return check.alertIfMissing
    ? result("needs_review", "El análisis es anterior a esta comprobación: vuelve a analizar el modelo para obtener el límite del documento.")
    : result("not_verifiable", "Los documentos del proyecto no fijan este límite.")
  if (limit.comparator === "text" || limit.value === null) return result("needs_review", `El documento no fija un valor numérico${limit.condition ? `: ${limit.condition}` : "."}`)
  if (!sameUnit(check.unit, limit.unit)) return result("needs_review", `El límite viene en "${limit.unit}" y la medida en ${check.unit}.`)
  const value = limit.value, max = (check.comparator ?? limit.comparator) === "max"
  const required = check.requiredText?.(value) ?? `${max ? "máximo" : "mínimo"} ${reading(check.id, value, check.unit)}`
  const detected = measured.label ?? reading(check.id, measured.value, check.unit)
  if (check.id === "stair_riser" && limit.lower_bound != null &&
      (measured.value < limit.lower_bound - numericNoise(check.unit) ||
       (reviewBand(check.id, measured) > 0 && Math.abs(measured.value - limit.lower_bound) <= reviewBand(check.id, measured) + 1e-12 &&
        Math.abs(measured.value - limit.lower_bound) < Math.abs(measured.value - value)))) {
    const lower = { ...limit, lower_bound: undefined, value: limit.lower_bound, comparator: "min" as const }
    return classify(check, measured, lower, inputs)
  }
  const caveat = limit.condition ? ` Condición del documento: ${limit.condition.replace(/\.$/, "")}.` : ""
  const slack = max ? value - measured.value : measured.value - value
  if (check.id === "door_width" && measured.approximate)
    return result("needs_review", `${detected} frente a ${required}. El ancho exterior de la puerta no acredita el ancho libre de paso.`)
  const band = reviewBand(check.id, measured)
  if (band > 0 && Math.abs(slack) <= band + 1e-12) {
    const width = check.unit === "m" ? mm(band) : check.unit === "%" ? fmt(band) + " puntos porcentuales" : withUnit(band, check.unit)
    return result("needs_review", `${detected} frente a ${required}. La estimación está a ${width} o menos de un límite. Verifica la medida en el modelo.`)
  }
  if (slack < -numericNoise(check.unit)) return check.reviewIfFails ? result("needs_review", `${detected} frente a ${required}. ${check.reviewIfFails}`) : result("fails", `${detected} frente a ${required}.${caveat}`)
  // A setback, heritage buffer or additional height is not a second absolute cap.
  // Keep the cited condition visible without presenting its numbers as limits.
  if (check.id === "max_height" && limit.needs_review)
    return result("needs_review", `${detected} frente al límite general (${required}). Confirma qué condiciones de altura corresponden al predio.${caveat}`)
  const stricter = alternatives(limit).filter(n => max ? measured.value > n : measured.value < n)
  const others = stricter.map(n => withUnit(n, check.unit)).join(" o ")
  if (stricter.length && check.stricterNote) return result("complies",
    `Cumple la exigencia (${required}): ${detected}. El documento también fija ${others}. ${check.stricterNote}${caveat}`)
  if (stricter.length) return result("needs_review",
    `Cumple la exigencia (${required}): ${detected}, pero el documento fija ${others} en otros casos; confirma si alguno aplica al proyecto.${caveat}`)
  if (limit.needs_review && !limit.condition) return result("needs_review", "El límite se extrajo con dudas del documento; confirma la cita antes de darlo por cumplido.")
  return result("complies", `Cumple la exigencia (${required}): ${detected}.${caveat}`)
}

// ponytail: los valores alternativos se leen de los números de la condición (mismo orden de magnitud que el límite).
// Un campo "alternatives" estructurado en la respuesta del agente reemplazaría esta lectura.
function alternatives(limit: Limit) {
  const value = limit.value!
  const pattern = limit.check_id === "max_height"
    ? /\d+(?:[.,]\d+)?(?=\s*(?:m|metros?)\b(?!\s+(?:adicionales|de ancho|de franja)))/gi
    : /\d+(?:[.,]\d+)?/g
  const numbers = [...(limit.condition ?? "").matchAll(pattern)]
    .filter(n => limit.check_id !== "max_height" || !/(?:franja|ancho|deslinde|distancia|retiro)\s+(?:de\s+)?$/i.test(n.input.slice(0, n.index)))
    .map(n => Number(n[0].replace(",", ".")))
  return [...new Set(numbers)].filter(n => value > 0 && n >= value / 5 && n <= value * 5 && (limit.comparator === "max" ? n < value : n > value))
}

export function evaluate(metrics: Metrics, limits: Limit[], inputs: AnalysisInputs): CheckResult[] {
  const byId = new Map(limits.map(l => [l.check_id, l]))
  return CHECKS.map(check => {
    const limit = byId.get(check.id)
    let measured = check.measure(metrics, inputs)
    if (check.id === "stair_riser" && limit?.lower_bound != null && !("missing" in measured)) {
      const low = measured.instances?.reduce((a,b) => a.value < b.value ? a : b, measured.instances[0])
      if (low && limit.value != null) {
        const lower = classify(check, { ...measured, value: low.value }, limit, inputs)
        const upper = classify(check, measured, limit, inputs)
        if (STATUS_ORDER.indexOf(lower.status) < STATUS_ORDER.indexOf(upper.status))
          measured = { ...measured, value: low.value, element: low }
      }
    }
    const gate = check.applies?.(metrics, inputs)
    let classified = classify(check, measured, limit, inputs)
    if (!("missing" in measured) && classified.status === "complies" &&
        (measured.partial || measured.instances?.some(conflict))) {
      classified = { ...classified, status: "needs_review", reason: measured.partial
        ? "Cobertura parcial. Confirma los elementos pendientes antes de validar el conjunto."
        : "La geometría y los datos declarados difieren. Verifica la medida en el modelo." }
    }
    if (gate && gate.status !== "needs_review") return { ...classified, status: gate.status, reason: gate.reason }
    // Unsure whether it applies: what the model measures still goes along, but nothing is a firm failure.
    const result = gate && ["complies", "fails", "needs_review"].includes(classified.status)
      ? { ...classified, status: "needs_review" as const, reason: [gate.reason, classified.reason].filter(Boolean).join(" ") } : classified
    if ("missing" in measured || !measured.instances || (result.status !== "fails" && result.status !== "needs_review")) return result
    // Counts (rooms without a window) flag every counted element; measures compare each element with the limit.
    const instances = measured.instances.flatMap(({ value, ...element }) => {
      const individual = check.unit === "u" ? result : classify(check, { ...measured, value }, limit, inputs)
      const comparison = individual.status
      const status = comparison === "complies" && conflict({ ...element, value }) ? "needs_review" : comparison
      const comparedTo = individual.limit?.value != null && individual.limit.value !== result.limit?.value
        ? { comparedTo: individual.limit.value } : {}
      return status === "fails" || status === "needs_review" ? [{ ...element, ...comparedTo, value, status: gate ? "needs_review" as const : status }] : []
    })
    return { ...result, instances }
  })
}

// Dos llamadas al agente (PRC y OGUC) numeran sus citas desde S1: se desplazan para que no choquen.
export function offsetCitations(limits: Limit[], citations: Citation[], offset: number) {
  const ids = new Map(citations.map((citation, i) => [citation.id, `S${offset + i + 1}`]))
  const id = (old: string) => {
    const next = ids.get(old)
    if (!next) throw Error("INVALID_LIMITS")
    return next
  }
  return { limits: limits.map(l => ({ ...l, citation_ids: l.citation_ids.map(id) })), citations: citations.map(c => ({ ...c, id: id(c.id) })) }
}

export const fmt = (value: number) => value.toLocaleString("es-CL", { maximumFractionDigits: 2 })
const UNIT_LABEL: Record<string, string> = { m: " m", m2: " m²", coef: "", pisos: " pisos", u: "", estacionamientos: "", "%": " %", "W/m2K": " W/m²K", personas: " personas", "°": "°" }
export const withUnit = (value: number, unit: string | null) => `${decimal(value, digits(unit ?? ""))}${unit && unit in UNIT_LABEL ? UNIT_LABEL[unit] : unit ? ` ${unit}` : ""}`

// ---- Inventario normativo: cada disposición de la OGUC (lib/oguc-inventory.json) más los parámetros del instrumento territorial.

export interface Rule {
  id: string; title: number; chapter: string | null; article: string | null; numeral: string | null; subject: string
  kind: "requirement" | "procedure" | "general" | "repealed"; parameter: string
  destinations: string[]; interventions: string[]; territory: "any" | "urban" | "rural"; conditions: string[]; applies_if: string | null
  ifc: "auto" | "partial" | "no"; required_info: string[]; references: string[]; check: string | null
}
export interface Inventory {
  source: string; version: string; reviewed: boolean; titles: Record<string, string>; chapters: Record<string, string>
  subjects: Record<string, string>; rules: Rule[]
}
export interface Profile {
  // The IFC does not say whether the work is new, an extension, etc.: it is assumed and shown as such.
  intervention: string; destinations: string[] | null; territory: "urban" | "rural" | null
  conditions: Record<string, boolean>; instrument: string | null
  facts: { label: string; value: string; calculation?: string }[]; missing_bim: string[]
  // Only when the commune has a single zone in the MINVU list.
  thermal_zone?: string | null
}
export type Confidence = "alta" | "media" | "baja"
export interface Observation {
  rule_id: string; title: number; chapter: string | null; article: string | null; numeral: string | null; subject: string
  source: string; instrument: string | null
  element: { type: string; global_id: string | null; location: string | null } | null
  calculation?: string
  evidence_key?: string
  instances?: Instance[]
  parameter: string; required: string | null; detected: string | null; difference: string | null
  status: ComplianceStatus; explanation: string; recommendation: string | null; missing: string[]
  confidence: Confidence; validation: boolean; citation_ids: string[]
}

export const INTERVENTION_LABELS: Record<string, string> = {
  obra_nueva: "obra nueva", ampliacion: "ampliación", alteracion: "alteración", reparacion: "reparación", reconstruccion: "reconstrucción",
  rehabilitacion: "rehabilitación", cambio_destino: "cambio de destino", demolicion: "demolición", regularizacion: "regularización", urbanizacion: "urbanización",
}
const CONDITION_LABELS: Record<string, string> = {
  uso_publico: "edificio de uso público", edificio_colectivo: "edificio colectivo", subterraneo: "proyecto con subterráneos",
  vivienda_economica: "vivienda económica (DFL 2)", vivienda_social: "vivienda con financiamiento del Estado", copropiedad: "régimen de copropiedad",
  conjunto_armonico: "conjunto armónico", zona_catastrofe: "zona decretada afectada por catástrofe", patrimonio: "inmueble o zona de protección patrimonial",
  area_riesgo: "área de riesgo", loteo: "división o urbanización de terrenos",
}
// ponytail: el destino se deduce por palabras clave; el usuario lo confirma al iniciar el análisis.
const DESTINATION_WORDS: [RegExp, string][] = [
  [/vivienda|casa|departamento|residencial|habitacional/i, "vivienda"], [/hotel|hostal|hosped|apart/i, "hospedaje"], [/oficina/i, "oficinas"],
  [/comerci|local|tienda|mall/i, "comercio"], [/restaur|cafeter/i, "restaurante"], [/educa|colegio|escuela|jard[ií]n infantil|universidad/i, "educacion"],
  [/salud|cl[ií]nica|hospital|consultorio/i, "salud"], [/culto|iglesia|templo/i, "culto"], [/teatro|auditorio|cine/i, "reunion"],
  [/deport|gimnasio/i, "deporte"], [/industri|f[aá]brica|taller/i, "industria"], [/bodega/i, "bodega"], [/estacionamiento/i, "estacionamiento"],
]
const SPACE_DESTINATION: Record<string, string> = { dormitorio: "vivienda", estar: "vivienda", oficina: "oficinas", aula: "educacion" }
/** Destinos con los que el inventario de la OGUC decide si una disposición aplica. */
export const OGUC_DESTINATIONS: { id: string; label: string }[] = [
  { id: "social", label: "Asistencia social" }, { id: "bodega", label: "Bodega" }, { id: "caballerizas", label: "Caballerizas" },
  { id: "comercio", label: "Comercio" }, { id: "culto", label: "Culto" }, { id: "deporte", label: "Deporte" }, { id: "educacion", label: "Educación" },
  { id: "espacio_publico", label: "Espacio público" }, { id: "estacion_servicio", label: "Estación de servicio" }, { id: "estacionamiento", label: "Estacionamiento" },
  { id: "hospedaje", label: "Hospedaje" }, { id: "industria", label: "Industria" }, { id: "infraestructura", label: "Infraestructura" },
  { id: "reunion", label: "Locales de reunión" }, { id: "oficinas", label: "Oficinas" }, { id: "restaurante", label: "Restaurante" },
  { id: "salud", label: "Salud" }, { id: "seguridad", label: "Seguridad" }, { id: "terminal_transporte", label: "Terminal de transporte" },
  { id: "vivienda", label: "Vivienda" },
]
export const destinationLabel = (id: string) => OGUC_DESTINATIONS.find(d => d.id === id)?.label ?? id.replace(/_/g, " ")
export type DestinationSource = "ifc" | "ifc_spaces" | "sii"
const matchedDestinations = (text: string) => [...new Set(DESTINATION_WORDS.filter(([word]) => word.test(text)).map(([, id]) => id))]
/** One OGUC destination when the IFC or the SII name a single use. Several matches stay unselected. */
export function suggestDestination(input: { type?: string | null; spaceUses?: Record<string, { area?: number; count?: number }> | null; siiDestino?: string | null }): { id: string; source: DestinationSource } | null {
  const fromType = matchedDestinations(input.type ?? "")
  if (fromType.length > 1) return null
  if (fromType.length === 1) return { id: fromType[0], source: "ifc" }
  const areas = new Map<string, number>()
  for (const [use, stat] of Object.entries(input.spaceUses ?? {})) {
    const id = SPACE_DESTINATION[use]
    if (id) areas.set(id, (areas.get(id) ?? 0) + (stat?.area ?? stat?.count ?? 0))
  }
  const ranked = [...areas.entries()].sort((a, b) => b[1] - a[1])
  if (ranked.length === 1 || (ranked.length > 1 && ranked[0][1] > ranked[1][1])) return { id: ranked[0][0], source: "ifc_spaces" }
  const fromSii = matchedDestinations(input.siiDestino ?? "")
  return fromSii.length === 1 ? { id: fromSii[0], source: "sii" } : null
}
const PUBLIC_USE = ["hospedaje", "comercio", "restaurante", "educacion", "salud", "culto", "reunion", "deporte", "social", "seguridad", "terminal_transporte"]

const IPT_INFO = ["Certificado de Informaciones Previas (CIP) del predio", "Ordenanza y planos del instrumento de planificación vigente"]
// Sección 20 del listado de comprobaciones. Ningún valor vive aquí: cada límite sale del instrumento vigente para el predio.
const IPT_PARAMETERS: [string, string, string?][] = [
  ["zone", "Zona y subzona"], ["land_use", "Uso de suelo"], ["allowed_uses", "Usos permitidos y prohibidos"], ["min_lot", "Superficie predial mínima"],
  ["min_frontage", "Frente predial mínimo"], ["constructibility", "Coeficiente de constructibilidad", "constructibility"],
  ["ground_occupation", "Coeficiente de ocupación de suelo", "ground_occupation"], ["upper_occupation", "Coeficiente de ocupación de pisos superiores"],
  ["density", "Densidad máxima"], ["max_height", "Altura máxima", "max_height"], ["max_storeys", "Número máximo de pisos", "max_storeys"],
  ["grouping", "Agrupamiento"], ["rasantes", "Rasantes"], ["setback", "Distanciamientos", "setback"], ["front_yard", "Antejardines"],
  ["adosamiento", "Adosamientos"], ["continuity", "Continuidad"], ["ochavo", "Ochavos"], ["fences", "Cierros"], ["parking", "Estacionamientos", "parking"],
  ["bike_parking", "Estacionamientos para bicicletas"], ["equipment", "Condiciones especiales de equipamiento"], ["green_areas", "Áreas verdes"],
  ["cessions", "Cesiones"], ["roads", "Vialidad estructurante"], ["official_line", "Líneas oficiales"], ["building_line", "Líneas de edificación"],
  ["public_utility", "Afectaciones de utilidad pública"], ["risk", "Áreas de riesgo"], ["protection", "Áreas de protección"],
  ["non_buildable", "Franjas no edificables"], ["infrastructure", "Restricciones por infraestructura"], ["urbanization", "Condiciones de urbanización"],
  ["incentives", "Incentivos normativos"], ["special", "Normas especiales de la zona"],
]
export const IPT_RULES: Rule[] = [
  { id: "ipt-instruments", label: "Instrumentos aplicables al predio: Plan Regional de Desarrollo Urbano, Plan Regulador Intercomunal o Metropolitano, Plan Regulador Comunal, Plan Seccional, límite urbano, modificaciones, enmiendas y planos" },
  ...IPT_PARAMETERS.map(([id, label, check]) => ({ id: `ipt-${id}`, label, check })),
].map(({ id, label, check }: { id: string; label: string; check?: string }) => ({
  id, title: 2, chapter: null, article: null, numeral: null, subject: "planning", kind: "requirement", parameter: label,
  destinations: [], interventions: [], territory: "any", conditions: [], applies_if: null, ifc: check ? "auto" : "no",
  required_info: IPT_INFO, references: [], check: check ?? null,
}))

/** Zona térmica por comuna según el listado MINVU (lib/thermal-zones.json); varias filas = depende de la altitud o el meridiano. */
export interface ThermalZone { zone: string; meridian?: string; altitude?: string }
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/gi, "").toLowerCase()
export function thermalZone(communes: Record<string, ThermalZone[]>, name: string | null | undefined) {
  if (!name) return null
  return Object.entries(communes).find(([commune]) => plain(commune) === plain(name))?.[1] ?? null
}
export function thermalText(zones: ThermalZone[] | null | undefined) {
  if (!zones?.length) return "Sin determinar (la comuna no figura en el listado MINVU)"
  if (zones.length === 1) return `${zones[0].zone} (listado MINVU, NCh 1079)`
  // ponytail: communes with several zones stay unresolved; the project's longitude (meridian) and an elevation API (altitude) would pick one.
  return `${zones.map(z => `${z.zone} (${[z.meridian && `meridiano ${z.meridian}`, z.altitude && `${z.altitude} msnm`].filter(Boolean).join(", ")})`).join(" o ")
    } según altitud/meridiano (confirmar con la ubicación del predio; listado MINVU, NCh 1079)`
}

export function profileOf(metrics: Metrics, project: { type: string | null; outside_prc: boolean; instrument: string | null; thermal?: ThermalZone[] | null; destination?: string | null }): Profile {
  const named = DESTINATION_WORDS.filter(([word]) => word.test(project.type ?? "")).map(([, d]) => d)
  const uses = (metrics.space_uses ?? {}) as Record<string, { count: number; area: number }>
  const fromSpaces = Object.keys(uses).flatMap(u => SPACE_DESTINATION[u] ?? []).filter(d => !named.includes(d))
  // undefined keeps the deduction; null is an explicit "sin determinar"; a string is the destination confirmed in the dialog.
  const destinations = project.destination === undefined ? [...new Set([...named, ...fromSpaces])] : project.destination ? [project.destination] : []
  const measure = (key: string) => metrics[key] as Measure | null | undefined
  const below = typeof metrics.storeys_below_ground === "number" ? metrics.storeys_below_ground : null
  const conditions: Record<string, boolean> = {}
  if (below !== null) conditions.subterraneo = below > 0
  if (destinations.length) conditions.uso_publico = destinations.some(d => PUBLIC_USE.includes(d))
  const facts = [
    { label: "Tipo de intervención", value: "Obra nueva (supuesto: el IFC no indica el tipo de intervención)" },
    { label: "Destino", value: project.destination ? `${destinationLabel(project.destination)} (indicado al iniciar el análisis)`
      : project.destination === null ? "Sin determinar"
      : destinations.length ? [named.length ? `${named.join(", ")} (según el tipo de proyecto${project.type ? ` "${project.type}"` : ""})` : "",
        fromSpaces.length ? `${[...new Set(fromSpaces)].join(", ")} (según los recintos del modelo)` : ""].filter(Boolean).join("; ") : "Sin determinar" },
    { label: "Área", value: project.outside_prc ? "Fuera del límite urbano del PRC" : project.instrument ? `Urbana (${project.instrument})` : "Sin determinar" },
    ...([["storeys_above_ground", "Pisos sobre terreno", "pisos"], ["height_above_ground", "Altura total", "m"], ["built_area_total", "Superficie construida total", "m2"],
      ["built_area_above_ground", "Superficie construida sobre terreno", "m2"], ["footprint_area", "Huella", "m2"], ["site_area", "Superficie del predio (IFC)", "m2"],
      ["parking_spaces", "Estacionamientos modelados", "u"]] as const)
      .flatMap(([key, label, unit]) => { const m = measure(key); return m ? [{ label, calculation: rawUnit(m.value, unit), value: `${withUnit(m.value, unit)}${m.approximate ? " (aprox.)" : ""}` }] : [] }),
    ...(below !== null ? [{ label: "Subterráneos", value: String(below) }] : []),
    ...(typeof metrics.spaces === "number" ? [{ label: "Recintos (IfcSpace)", value: String(metrics.spaces) }] : []),
    ...(Object.keys(uses).length ? [{ label: "Recintos por uso", value: Object.entries(uses).map(([u, v]) => `${u.replace(/_/g, " ")}: ${v.count}`).join(", ") }] : []),
    ...(typeof metrics.occupancy === "number" ? [{ label: "Carga de ocupación declarada", value: `${metrics.occupancy} personas` }] : []),
    ...(typeof metrics.buildings === "number" && metrics.buildings > 1 ? [{ label: "Edificios", value: String(metrics.buildings) }] : []),
    { label: "Zona térmica", value: thermalText(project.thermal) },
  ]
  const missing_bim: string[] = ([["site_area", "Polígono del predio (IfcSite)"], ["min_space_clear_height", "Recintos con altura (IfcSpace)"],
    ["min_door_width", "Ancho de puertas"], ["max_riser_height", "Contrahuella de escaleras"], ["min_tread_length", "Huella de escaleras"],
    ["parking_spaces", "Recintos de estacionamiento"]] as const).filter(([key]) => !measure(key)).map(([, label]) => label as string)
    .concat(Array.isArray(metrics.bim_gaps) ? metrics.bim_gaps as string[] : [])
  return { intervention: "obra_nueva", destinations: destinations.length ? destinations : null, territory: project.outside_prc ? "rural" : project.instrument ? "urban" : null,
    conditions, instrument: project.instrument, facts, missing_bim, thermal_zone: project.thermal?.length === 1 ? project.thermal[0].zone : null }
}

const list = (values: string[], labels: Record<string, string> = {}) => values.map(v => labels[v] ?? v.replace(/_/g, " ")).join(", ")
const AREA: Record<string, string> = { urban: "urbana", rural: "rural" }

/** null si la disposición aplica al proyecto; si no, el estado que corresponde y por qué. */
export function applicability(rule: Rule, p: Profile): Pick<Observation, "status" | "explanation" | "confidence" | "missing"> | null {
  const na = (explanation: string, confidence: Confidence = "media") => ({ status: "not_applicable" as const, explanation, confidence, missing: [] })
  const pending = (explanation: string, missing: string[]) => ({ status: "not_verifiable" as const, explanation, confidence: "baja" as const, missing })
  if (rule.kind === "repealed") return na("Disposición derogada.", "alta")
  if (rule.kind === "general") return na("Disposición general: no impone exigencias al proyecto.")
  if (rule.interventions.length && !rule.interventions.includes(p.intervention)) {
    return na(`Aplica a ${list(rule.interventions, INTERVENTION_LABELS)}; se asumió obra nueva porque el IFC no indica el tipo de intervención.`)
  }
  if (rule.territory !== "any") {
    if (!p.territory) return pending(`Aplica solo en área ${AREA[rule.territory]}; falta confirmar el área del predio.`, ["Certificado de Informaciones Previas (CIP) del predio"])
    if (p.territory !== rule.territory) return na(`Aplica solo en área ${AREA[rule.territory]}; el predio está en área ${AREA[p.territory]}.`)
  }
  if (rule.destinations.length) {
    if (!p.destinations) return pending(`Aplica a destinos ${list(rule.destinations)}; no se pudo determinar el destino del proyecto.`, ["Destino del proyecto"])
    if (!rule.destinations.some(d => p.destinations!.includes(d))) return na(`Aplica a destinos ${list(rule.destinations)}; el proyecto es ${list(p.destinations)}.`)
  }
  const unknown = rule.conditions.filter(c => p.conditions[c] === undefined)
  const unmet = rule.conditions.find(c => p.conditions[c] === false)
  if (unmet) return na(`Aplica a ${CONDITION_LABELS[unmet] ?? unmet}; no corresponde al proyecto.`)
  if (unknown.length) return pending(`Aplica si es ${list(unknown, CONDITION_LABELS)}; falta confirmarlo.`, unknown.map(c => `Confirmar si es ${CONDITION_LABELS[c] ?? c}`))
  return null
}

const MODEL_REVIEW = "Verificación profesional en el modelo o en los planos"
const measuredText = (m: Measure) => `${m.label ?? withUnit(m.value, m.unit)}${m.approximate ? " (aprox.)" : ""}`
const limitText = (id: string, l: NonNullable<CheckResult["limit"]>) => l.value == null ? null : `${l.comparator === "max" ? "máximo" : "mínimo"} ${reading(id, l.value, l.unit ?? "")}`
const CHECK_EXPLANATION: Partial<Record<ComplianceStatus, string>> = {
  complies: "La medida del modelo cumple el límite.", fails: "La medida del modelo no cumple el límite.",
}

function fromCheck(rule: Rule, r: CheckResult): Pick<Observation, "calculation" | "element" | "instances" | "required" | "detected" | "difference" | "status" | "explanation" | "recommendation" | "missing" | "confidence" | "validation" | "citation_ids"> {
  const e = r.measured?.element
  const custom = CHECKS.find(c => c.id === r.check_id)?.requiredText
  const required = r.limit ? (custom && r.limit.value != null ? custom(r.limit.value) : limitText(r.check_id, r.limit)) : null
  const step = isStep(r.check_id)
  const rows = r.measured?.instances ?? []
  const geometric = rows.filter(i => i.source === "geometry").length
  const declared = rows.filter(i => i.source === "declared").length
  const conflicts = rows.filter(conflict).length
  const origin = r.measured && ({ geometry: "Geometría", declared: "Declaración IFC", user: "Dato confirmado" })[r.measured.source]
  const trace = [
    geometric || declared ? `Geometría: ${geometric} · Declaración IFC: ${declared}` : null,
    conflicts ? `Discrepancias con el IFC: ${conflicts}` : null,
    r.measured?.partial ? "Cobertura parcial" : null,
    r.check_id === "door_width" && r.measured?.approximate ? "Ancho exterior, confirmar paso libre" : null,
  ].filter(Boolean).join(" · ")
  const detected = r.measured ? `${step ? mm(r.measured.value) + (r.measured.approximate ? " (aprox.)" : "") : measuredText(r.measured)}${r.measured.note ? ` · ${r.measured.note}` : ""}${trace ? " · " + trace : ""}` : null
  const comparable = r.limit && sameUnit(CHECKS.find(c => c.id === r.check_id)?.unit ?? "", r.limit.unit)
  const delta = r.measured && r.limit?.value != null && comparable ? r.measured.value - r.limit.value : null
  const approximate = !!r.measured?.approximate
  const difference = (v: number) => {
    const unit = r.measured!.unit
    const d = Math.abs(v) <= numericNoise(unit) ? 0 : v
    const resolution = step ? .0001 : 10 ** -digits(unit)
    const show = (n: number) => reading(r.check_id, n, unit)
    if (d !== 0 && Math.abs(d) < resolution / 2)
      return (d > 0 ? "Por encima en menos de " : "Por debajo en menos de ") + show(resolution)
    return (d > 0 ? "+" : "") + show(d)
  }
  return {
    calculation: r.measured ? calculation(r.check_id, r.measured.value, r.measured.unit, comparable ? r.limit?.value : null) : undefined,
    required, detected, status: r.status, citation_ids: r.citation_ids,
    element: e ? { type: e.type, global_id: e.guid, location: [e.storey, e.name].filter(Boolean).join(" · ") || null } : null,
    instances: r.instances?.map(i => ({ global_id: i.guid, type: i.type, location: [i.storey, i.name].filter(Boolean).join(" · ") || null, status: i.status,
      calculation: calculation(r.check_id, i.value, r.measured!.unit, comparable ? i.comparedTo ?? r.limit?.value : null)
        + (i.declared_value != null ? " · IFC " + rawUnit(i.declared_value, "m") : i.geometry_value != null ? " · Geometría " + rawUnit(i.geometry_value, "m") : ""),
      detected: (r.check_id === "habitable_window" ? "Sin ventana al exterior" : step ? mm(i.value) : withUnit(i.value, r.measured!.unit))
        + (i.source === "geometry" ? " · Geometría" : i.source === "declared" ? " · IFC" : "")
        + (i.declared_value != null ? " · IFC " + reading(r.check_id, i.declared_value, "m") : i.geometry_value != null ? " · Geometría " + reading(r.check_id, i.geometry_value, "m") : ""),
      difference: comparable && r.limit?.value != null && r.check_id !== "habitable_window" ? difference(i.value - (i.comparedTo ?? r.limit.value)) : null })),
    difference: delta === null ? null : difference(delta),
    explanation: [r.reason ?? CHECK_EXPLANATION[r.status], origin && !geometric && !declared ? `Origen de la medida · ${origin}.` : null].filter(Boolean).join(" "),
    recommendation: r.status === "fails" ? `Ajustar el proyecto para cumplir: ${rule.parameter}${required ? ` (${required})` : ""}.`
      : r.status === "needs_review" ? "Revisar con un profesional antes de ingresar el permiso." : null,
    missing: r.status === "not_verifiable" ? (r.measured ? rule.required_info : [r.reason ?? "Medida del modelo"]) : [],
    confidence: r.status === "not_verifiable" ? "baja" : r.status === "needs_review" || approximate || conflicts || r.measured?.partial ? "media" : "alta",
    validation: step || r.status !== "complies" || approximate,
  }
}

/** Disposición del inventario que evalúa cada comprobación automática. */
export function linkChecks(rules: Pick<Rule, "id" | "article" | "parameter" | "check">[]) {
  const links = new Map<string, string[]>()
  const add = (ruleId: string, checkId: string) => links.set(ruleId, [...links.get(ruleId) ?? [], checkId])
  for (const rule of rules) if (rule.check) add(rule.id, rule.check)
  for (const check of CHECKS) {
    if (!check.oguc) continue
    const inArticle = rules.filter(r => r.article === check.oguc!.article)
    const rule = inArticle.find(r => check.oguc!.match.test(r.parameter)) ?? inArticle[0]
    if (rule) add(rule.id, check.id)
  }
  return links
}

/** Una observación por disposición del inventario; las que tienen comprobación automática toman su resultado (el peor, si son varias). */
export function observe(rules: Rule[], profile: Profile, checks: CheckResult[], source: string, evidence: Record<string, string> = {}): Observation[] {
  const byCheck = new Map(checks.map(c => [c.check_id, c]))
  const links = linkChecks(rules)
  return rules.map(listed => {
    const rule = profile.thermal_zone ? { ...listed, required_info: listed.required_info.filter(i => !/zona térmica/i.test(i)) } : listed
    const ipt = rule.id.startsWith("ipt-")
    const base = {
      rule_id: rule.id, title: rule.title, chapter: rule.chapter, article: rule.article, numeral: rule.numeral, subject: rule.subject,
      source: ipt ? profile.instrument ?? "Instrumento de planificación territorial (no cargado)" : source, instrument: ipt ? profile.instrument : null,
      element: null, parameter: rule.parameter, required: null, detected: null, difference: null, recommendation: null, citation_ids: [] as string[],
    }
    const skip = applicability(rule, profile)
    if (skip) return { ...base, ...skip, validation: skip.status !== "not_applicable", recommendation: skip.missing.length ? `Incorporar: ${skip.missing.join("; ")}.` : null }
    const linked = (links.get(rule.id) ?? []).map(id => byCheck.get(id)).filter((c): c is CheckResult => !!c)
    if (linked.length === 1) return { ...base, ...fromCheck(rule, linked[0]) }
    if (linked.length) {
      const parts = linked.map(c => ({ label: c.label, ...fromCheck(rule, c) }))
      const worst = parts.reduce((a, b) => STATUS_ORDER.indexOf(b.status) < STATUS_ORDER.indexOf(a.status) ? b : a)
      const join = (key: "required" | "detected" | "difference" | "calculation") => parts.filter(p => p[key]).map(p => `${p.label}: ${p[key]}`).join(" · ") || null
      return { ...base, ...worst, calculation: join("calculation") ?? undefined, required: join("required"), detected: join("detected"), difference: join("difference"),
        explanation: [...new Set(parts.map(p => p.explanation).filter(Boolean))].join(" "),
        missing: [...new Set(parts.flatMap(p => p.missing))], instances: parts.flatMap(p => p.instances ?? []), citation_ids: [...new Set(parts.flatMap(p => p.citation_ids))],
        validation: parts.some(p => p.validation) }
    }
    const key = rule.kind === "requirement" && rule.ifc !== "no" ? rule.subject : null
    const found = key ? evidence[key] ?? null : null
    const why = rule.kind === "procedure" ? "Antecedente de tramitación: no se comprueba con el modelo IFC."
      : rule.ifc === "no" ? "Requiere antecedentes que no están en el modelo IFC."
      : found ? "Urbai todavía no compara esta exigencia automáticamente; el valor detectado resume lo que trae el modelo."
      : "Urbai todavía no comprueba esta exigencia con el modelo IFC."
    const missing = rule.required_info.length ? rule.required_info : [MODEL_REVIEW]
    return { ...base, ...(key ? { evidence_key: key } : {}), detected: found, status: "not_verifiable" as const, explanation: `${why}${rule.applies_if ? ` Aplica si: ${rule.applies_if}.` : ""}`,
      missing, recommendation: `Incorporar: ${missing.join("; ")}.`, confidence: "baja" as const, validation: true }
  })
}

export function countByStatus(results: { status: ComplianceStatus }[]) {
  const counts = Object.fromEntries(STATUS_ORDER.map(s => [s, 0])) as Record<ComplianceStatus, number>
  for (const r of results) counts[r.status]++
  return counts
}

const DOC_ACRONYMS = new Set(["oguc", "lguc", "prc", "pri", "prms", "ddu", "minvu"])
/** Nombre visible de un markdown normativo: oguc_octubre_2026.md → "OGUC Octubre 2026". Otros archivos quedan igual. */
export function documentLabel(filename: string) {
  const base = filename.replace(/\.md$/i, "")
  if (base === filename) return filename
  return base.split(/[_-]+/).filter(Boolean).map(part => {
    const lower = part.toLowerCase()
    if (DOC_ACRONYMS.has(lower)) return lower.toUpperCase()
    if (/^\d+$/.test(part)) return part
    return lower.charAt(0).toUpperCase() + lower.slice(1)
  }).join(" ")
}
/** Quita los .md de un texto mostrado al usuario. */
export const publicText = (text: string) => text.replace(/[\w.-]+\.md\b/gi, documentLabel)

export const ruleRef = (o: Pick<Observation, "article" | "numeral" | "source">) => o.article ? `Art. ${o.article}${o.numeral ? `, ${o.numeral}` : ""}` : publicText(o.source)

/**
 * Detalle del último análisis para el chat: los resultados de las comprobaciones automáticas, las medidas por elemento
 * y lo que el mensaje nombre (artículos, GUID, nombre o piso de un elemento), para que el agente explique cada estado.
 */
export function analysisChatContext(analysis: Pick<Analysis, "inputs" | "results" | "counts" | "metrics" | "limits">, message: string) {
  const results = analysis.results ?? [], text = message.toLocaleLowerCase()
  const articles = new Set(message.match(/\d+\.\d+\.\d+/g) ?? [])
  const named = (values: (string | null | undefined)[]) => values.some(v => v && v.length >= 3 && text.includes(v.toLocaleLowerCase()))
  const observed = (o: Observation) => [`${ruleRef(o)}, ${o.parameter.replace(/\.$/, "")}`, STATUS_LABELS[o.status],
    o.required && `exigencia ${o.required}`, o.detected && `medido en el modelo ${o.detected}`, o.explanation && `motivo: ${o.explanation.replace(/\.$/, "")}`,
    o.instances?.length && `elementos observados: ${o.instances.slice(0, 10).map(i => `${i.type} ${i.global_id}${i.location ? ` (${i.location})` : ""} ${i.detected}`).join("; ")}`,
    o.missing.length && `falta: ${o.missing.join("; ")}`].filter(Boolean).join(" · ")
  const shown = results.filter(o => ["fails", "needs_review", "complies"].includes(o.status) || (o.article && articles.has(o.article))).slice(0, 30)
  const lines = [
    `Último análisis normativo del modelo IFC v${analysis.inputs.version ?? "?"}${analysis.inputs.filename ? ` (${analysis.inputs.filename})` : ""}: ${
      STATUS_ORDER.filter(s => analysis.counts?.[s]).map(s => `${analysis.counts![s]} ${STATUS_LABELS[s].toLowerCase()}`).join(", ")}.`,
    "Cómo se clasificó: Urbai compara cada medida del modelo con el límite extraído de los documentos del proyecto, sin IA. \"Revisar\" significa que el motivo indicado impide confirmar el resultado con el modelo; \"Sin antecedentes\", que falta la medida o el límite.",
    ...(analysis.inputs.profile?.facts.length ? [`Caracterización del proyecto: ${analysis.inputs.profile.facts.map(f => `${f.label}: ${f.value}`).join("; ")}.`] : []),
    ...(shown.length ? ["Resultados:", ...shown.map(o => `- ${observed(o)}`)] : []),
  ]
  const metrics = analysis.metrics
  if (!metrics) return lines.join("\n")
  const comparators = new Map((analysis.limits?.limits ?? []).map(l => [l.check_id, l.comparator]))
  const measured = CHECKS.flatMap(c => {
    const m = c.measure(metrics, analysis.inputs)
    if ("missing" in m || !m.instances?.length) return []
    // ponytail: the 8 elements closest to failing plus the ones the message names; enough for a house, a tool call would scale to any model.
    const worst = [...m.instances].sort((a, b) => comparators.get(c.id) === "max" ? b.value - a.value : a.value - b.value)
    const picked = [...new Set([...worst.slice(0, 8), ...m.instances.filter(i => named([i.guid, i.name, i.storey]))])]
    return [`- ${c.label} (${m.instances.length} elementos medidos${m.approximate ? ", medida aproximada" : ""}): ${
      picked.map(i => `${i.type} ${i.guid}${[i.storey, i.name].filter(Boolean).length ? ` (${[i.storey, i.name].filter(Boolean).join(" · ")})` : ""} ${reading(c.id, i.value, m.unit)}`).join("; ")}`]
  })
  return [...lines, ...(measured.length ? ["Medidas por elemento:", ...measured] : [])].join("\n")
}

/** Texto plano con marcadores {{S#}} renumerados por orden de aparición, como lo muestra MessageWithCitations. */
export function buildSummary(results: Observation[], citations: Citation[], inventory: Pick<Inventory, "source" | "version" | "titles">) {
  const counts = countByStatus(results)
  const known = new Map(citations.map(c => [c.id, c]))
  const order: string[] = []
  const marks = (ids: string[]) => ids.filter(id => known.has(id)).map(id => {
    if (!order.includes(id)) order.push(id)
    return ` {{S${order.indexOf(id) + 1}}}`
  }).join("")
  const lines = [`Análisis normativo preliminar del modelo IFC: ${results.length} disposiciones revisadas (${inventory.source} ${inventory.version} e instrumento territorial).`,
    STATUS_ORDER.filter(s => counts[s]).map(s => `${STATUS_LABELS[s]}: ${counts[s]}`).join(" · "), ""]
  for (const status of ["fails", "needs_review", "complies"] as const) {
    const items = results.filter(r => r.status === status)
    if (!items.length) continue
    lines.push(`${STATUS_LABELS[status]}:`)
    for (const r of items) {
      const explained = r.status !== "complies" && !Object.values(CHECK_EXPLANATION).includes(r.explanation)
      const detail = [r.detected && `medido ${r.detected}`, r.required, explained && r.explanation.replace(/\.$/, "")].filter(Boolean).join("; ")
      lines.push(`• ${ruleRef(r)}, ${r.parameter.replace(/\.$/, "")}${detail ? `: ${detail}` : ""}${marks(r.citation_ids)}.`)
    }
    lines.push("")
  }
  const pending = results.filter(r => r.status === "not_verifiable")
  if (pending.length) {
    lines.push(`${STATUS_LABELS.not_verifiable} (${pending.length}), por título:`)
    for (const [title, items] of Object.entries(Object.groupBy(pending, r => String(r.title)))) {
      lines.push(`• Título ${title}${inventory.titles[title] ? `, ${inventory.titles[title].toLowerCase()}` : ""}: ${items!.length}.`)
    }
    const needed = Object.entries(Object.groupBy(pending.flatMap(r => r.missing).filter(m => m !== MODEL_REVIEW), m => m)).sort((a, b) => b[1]!.length - a[1]!.length).slice(0, 8)
    lines.push("", `Antecedentes que más se repiten: ${needed.map(([m, n]) => `${m} (${n!.length})`).join("; ")}.`, "")
  }
  lines.push("Es una revisión preliminar basada en el modelo IFC y en los documentos del proyecto. No reemplaza la revisión de un profesional ni el permiso de edificación.")
  return {
    text: lines.join("\n"),
    citations: order.map((id, i) => ({ ...known.get(id)!, id: `S${i + 1}` })),
  }
}

// ---- Informe urbanístico: tabla IPT y condicionantes a partir del último análisis.

type ReportAnalysis = Pick<Analysis, "inputs" | "limits" | "results"> | null
export interface IptRow { id: string; label: string; norm: string; project: string | null; status: ComplianceStatus | null; sources: string | null }
// Orden de la tabla del Certificado de Informaciones Previas.
const IPT_TABLE: [string, string][] = [
  ["ipt_land_use", "Uso de suelo permitido"], ["ipt_min_lot", "Superficie predial mínima"], ["ipt_density", "Densidad máxima"],
  ["max_height", "Altura máxima de edificación"], ["max_storeys", "Número máximo de pisos"], ["ipt_grouping", "Sistema de agrupamiento"],
  ["constructibility", "Coeficiente de constructibilidad"], ["ground_occupation", "Coeficiente de ocupación de suelo"], ["ipt_rasante", "Rasante"],
  ["ipt_adosamiento", "Adosamientos"], ["setback", "Distanciamientos"], ["ipt_front_yard", "Antejardín"], ["parking", "Estacionamientos"], ["ipt_fences", "Cierros"],
]

function normText(limit: Limit | undefined) {
  if (!limit || limit.status === "not_found") return "Sin antecedentes: verificar en CIP"
  if (limit.status === "not_applicable") return publicText(`No aplica${limit.condition ? `: ${limit.condition}` : ""}`)
  return publicText([limit.value != null && withUnit(limit.value, limit.unit), limit.condition].filter(Boolean).join(". ") || "Ver documento citado")
}
const citedArticles = (analysis: ReportAnalysis, ids: string[]) => {
  const articles = new Map((analysis?.limits?.citations ?? []).map(c => [c.id, c.article]))
  return publicText([...new Set(ids.map(id => articles.get(id)).filter(Boolean))].join(" · ")) || null
}
// Same results the panel shows: analyses made before the inventory have none.
const reportResults = (analysis: ReportAnalysis) => analysis?.inputs.inventory ? analysis.results ?? [] : []

/** Norma del instrumento territorial y, del análisis guardado, medida y estado por parámetro; las filas sin límite piden verificar en el CIP. */
export function iptRows(analysis: ReportAnalysis): IptRow[] {
  const limits = new Map((analysis?.limits?.limits ?? []).map(l => [l.check_id, l]))
  const results = new Map(reportResults(analysis).map(r => [r.rule_id, r]))
  return IPT_TABLE.map(([id, label]) => {
    const limit = limits.get(id), observed = results.get(`ipt-${id === "ipt_rasante" ? "rasantes" : id.replace(/^ipt_/, "")}`)
    return {
      id, label, project: observed?.detected ?? null, status: observed?.status ?? null,
      norm: !analysis ? "Sin análisis normativo" : analysis.inputs.outside_prc ? "Fuera del PRC: verificar en CIP / PRI" : normText(limit),
      sources: citedArticles(analysis, limit?.citation_ids ?? []),
    }
  })
}

/** Disposiciones de la OGUC con comprobación automática, tal como quedaron en el análisis; label nombra las comprobaciones que agrupa. */
export function ogucRows(analysis: ReportAnalysis) {
  const results = reportResults(analysis).filter(r => !r.rule_id.startsWith("ipt-"))
  const links = linkChecks(results.map(r => ({ id: r.rule_id, article: r.article, parameter: r.parameter, check: null })))
  return results.filter(r => links.has(r.rule_id))
    .map(r => ({ ...r, label: links.get(r.rule_id)!.map(id => CHECKS.find(c => c.id === id)!.label).join(" · ") }))
}

/** Áreas de riesgo, protección o condiciones especiales que el PRC fija para la zona, o null si no las indica. */
export function specialConditions(analysis: ReportAnalysis) {
  const limit = analysis?.limits?.limits.find(l => l.check_id === "ipt_special")
  if (limit?.status !== "found" || !limit.condition) return null
  return { text: publicText(limit.condition), sources: citedArticles(analysis, limit.citation_ids) }
}

/** El análisis leyó un PRC antes de que se extrajera la tabla IPT completa: conviene volver a analizar. */
export const iptOutdated = (analysis: ReportAnalysis) =>
  !!analysis?.inputs.prc && !analysis.inputs.outside_prc && !analysis.limits?.limits.some(l => l.check_id === IPT_FIELDS[0].id)

export function objectText(profile: Pick<Profile, "destinations" | "territory"> | null | undefined, project: { commune: string | null; type: string | null }) {
  const destination = profile?.destinations?.length ? profile.destinations.join(", ") : project.type?.toLowerCase() ?? "por definir"
  return `Evaluar la factibilidad de construir una edificación con destino ${destination}${profile?.territory ? ` en el área ${AREA[profile.territory]}` : ""}${
    project.commune ? ` de la comuna de ${project.commune}` : ""}, según la normativa urbanística vigente (PRC/OGUC) y la normativa adicional aplicable.`
}

/** Antecedentes que más se repiten entre las disposiciones sin antecedentes. */
export function missingAntecedents(results: Observation[], limit = 8) {
  const counts = new Map<string, number>()
  for (const m of results.filter(r => r.status === "not_verifiable").flatMap(r => r.missing)) if (m !== MODEL_REVIEW) counts.set(m, (counts.get(m) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit)
}

