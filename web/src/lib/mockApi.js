/**
 * Stateful in-memory mock of doc/API_CONTRACT.md.
 * Enables the full visitor + merchant + transparency flow without a backend.
 */

const ISSUER = 'GMOCKISSUERXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXA'
const CENTRO = 'GMOCKCENTROXXXXXXXXXXXXXXXXXXXXXXXXXXXXXB'
const USDC_ISSUER = 'GMOCKUSDCXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXC'

const STOPS = [
  {
    id: 'pc',
    nombre: 'Memorial Malvinas Argentinas',
    lugar: 'Parque Central, Ciudad de Mendoza',
    lat: -32.877,
    lng: -68.846,
    coordsVerificadas: false,
    foto: "/fotos/pc.jpg",
    fotoAlt: "Un soldado con uniforme histórico hace guardia junto al muro del Memorial, iluminado de noche, donde se lee la cronología de Malvinas.",
    fotoCredito: "Foto: Prensa Municipalidad de Mendoza (vía Sitio Andino)",
    fotoFuente: "https://www.sitioandino.com.ar/departamentales/ciudad-mendoza-asi-fue-la-tradicional-vigilia-los-veteranos-y-caidos-n5674137",
    audio: null,
    historiaCorta:
      'Pensado por veteranos de Malvinas y construido por la Ciudad de Mendoza, el memorial se inauguró el 15 de mayo de 2023 en el Parque Central. Un muro de 50 metros cuenta la historia de Malvinas de un lado y recuerda del otro a los 15 mendocinos caídos en la guerra.',
    historiaLarga:
      '### Una idea de los veteranos\n\nLa idea del memorial nació de un grupo de veteranos de Malvinas que le propuso a la Municipalidad de la Ciudad de Mendoza tener un espacio donde recordar a quienes combatieron y a quienes no volvieron.',
    fuentesLugar: [
      {
        label: 'Municipalidad de la Ciudad de Mendoza, 15/5/2023',
        url: 'https://prensa.ciudaddemendoza.gob.ar/2023/05/15/ulpiano-suarez-inauguro-el-nuevo-memorial-malvinas-argentinas-en-el-parque-central/',
      },
    ],
    testimonioDe: "Miguel Rivero",
    historia:
      'Miguel Rivero es mendocino, integró la Compañía de Comandos 601 durante la guerra de Malvinas en tareas de reconocimiento y comunicaciones, y forma parte de la Asociación Cuyana de Veteranos de Malvinas (ACUVEMA). Desde allí comparte sus vivencias para mantener viva la memoria:\n\n«No hablemos solo de Malvinas, hablemos de la Patria. Nuestra Argentina es tu casa, donde está tu familia, tus creencias, tus recuerdos, todo, todo tu ser está en Argentina, en tu casa ¿Qué no harías para defender tu casa? Yo creo que haríamos todo ¿Qué no harías por defender a tu familia? Yo creo que daríamos todo».',
    fuente:
      'Extracto citado de la entrevista a Miguel Rivero (24/5/2022), en Ecos de Malvinas: 41 años, 41 entrevistas (coord. Mariana Cóvolo y Jorge C. Dragonetti, EdiUC — Universidad de Congreso, 2023, p. 75).',
    fuenteUrl:
      'https://ediuc.ucongreso.edu.ar/wp-content/uploads/sites/6/2024/05/Malvinas_digital.pags_.2024.ok_.pdf',
  },
  {
    id: 'plu',
    nombre: 'Plaza Héroes de Malvinas',
    lugar: 'IV Brigada Aérea, El Plumerillo',
    lat: -32.832,
    lng: -68.793,
    coordsVerificadas: false,
    foto: "/fotos/plu.jpg",
    fotoAlt: "La plaza con el monumento y dos aviones de la Fuerza Aérea expuestos al aire libre.",
    fotoCredito: "Foto: Cristian Lozano / Sitio Andino",
    fotoFuente: "https://www.sitioandino.com.ar/fotogaleria/fotogaleria-los-espacios-que-conmemoran-nuestros-heroes-malvinas-mendoza-n5696428",
    audio: null,
    historiaCorta:
      'Junto a la entrada de la IV Brigada Aérea, esta plaza reúne una placa con los nombres de los caídos y tres aviones de la Fuerza Aérea: un A-4C, un Mirage III y un Morane Saulnier MS 760. La brigada existe desde 1933 y es la escuela de pilotos de caza del país.',
    historiaLarga:
      '### Un lugar con casi un siglo de historia\n\nLa plaza está en la zona de acceso de la IV Brigada Aérea de la Fuerza Aérea Argentina, en El Plumerillo, departamento de Las Heras.',
    fuentesLugar: [
      {
        label: 'Sitio Andino, espacios de memoria',
        url: 'https://www.sitioandino.com.ar/fotogaleria/fotogaleria-los-espacios-que-conmemoran-nuestros-heroes-malvinas-mendoza-n5696428',
      },
    ],
    testimonioDe: "Fernando Klix Berrotaran",
    historia:
      'El comodoro (R) Fernando Klix Berrotaran estuvo destinado en 1982 en la IV Brigada Aérea de El Plumerillo, donde voló A-4C y fue instructor en Morane Saulnier antes de ser desplegado a Malvinas como oficial de Control Aéreo Adelantado:\n\n«A principios del año 1982 me tocó ir como instructor a la Escuela de Caza donde yo había sido alumno. (...) Cuando una persona de las Fuerzas Armadas recibe una orden, cada uno debe evaluar si es por el bien del servicio. (...) En este caso no había dudas: definitivamente era por el bien del servicio y de nuestro país. Se iban a recuperar unas islas que estaban usurpadas y nosotros éramos los encargados de ir a defenderlas. Así que nadie dudó en ir a donde teníamos que ir».',
    fuente:
      'Extracto citado de la entrevista a Fernando Klix Berrotaran (6/10/2020), en Ecos de Malvinas: 41 años, 41 entrevistas (coord. Mariana Cóvolo y Jorge C. Dragonetti, EdiUC — Universidad de Congreso, 2023, pp. 157–158).',
    fuenteUrl:
      'https://ediuc.ucongreso.edu.ar/wp-content/uploads/sites/6/2024/05/Malvinas_digital.pags_.2024.ok_.pdf',
  },
  {
    id: 'coq',
    nombre: 'Monumento a los Caídos en Malvinas',
    lugar: 'Rotonda carril Gómez y Urquiza, Coquimbito, Maipú',
    lat: -32.97,
    lng: -68.75,
    coordsVerificadas: false,
    foto: "/fotos/coq.jpg",
    fotoAlt: "La rotonda vista desde arriba, con la silueta de las islas Malvinas sobre el césped.",
    fotoCredito: "Foto: Cristian Lozano / Sitio Andino",
    fotoFuente: "https://www.sitioandino.com.ar/fotogaleria/fotogaleria-los-espacios-que-conmemoran-nuestros-heroes-malvinas-mendoza-n5696428",
    audio: null,
    historiaCorta:
      'En la rotonda de Carril Gómez y Urquiza, vecinos de Maipú votaron remodelar este monumento en 2021. Tiene placas de bronce con nombres y los escudos de Mendoza y de Maipú. Maipú se reúne ahí a recordar a sus veteranos y a sus caídos.',
    historiaLarga:
      '### Un monumento en un cruce\n\nEl monumento está en la rotonda de Malvinas, en el Carril Urquiza y Adriano Gómez, en el distrito de Coquimbito, departamento de Maipú.',
    fuentesLugar: [
      {
        label: 'Cuyo Noticias, 3/4/2021',
        url: 'https://cuyonoticias.com/contenido/1050/maipu-rindio-homenaje-a-39-anos-de-la-guerra-de-malvinas',
      },
    ],
    testimonioDe: "Ramón Andrés Suárez",
    historia:
      'Ramón Andrés Suárez nació en 1959 en Coquimbito, Maipú, y durante la guerra de Malvinas integró la tripulación del crucero ARA General Belgrano, sobreviviendo a su hundimiento. En su testimonio recuerda a su compañero mendocino Osvaldo Martínez, quien le enseñó a prepararse antes de embarcar:\n\n«Siempre iba a tomarle la guardia a un compañero también mendocino, Osvaldo Martínez, que la tenía reclara porque ya hacía un par de años que estaba en el crucero. Él fue muy empático conmigo. Me contó sobre su vida, que había sido padre hacía poco tiempo… En un momento me pidió que tomara lápiz y papel y que anotara lo que debía conseguir antes del embarque. (...) Hice todo al pie de la letra».',
    fuente:
      'Extracto citado de la entrevista a Ramón Andrés Suárez (31/1/2023), en Ecos de Malvinas: 41 años, 41 entrevistas (coord. Mariana Cóvolo y Jorge C. Dragonetti, EdiUC — Universidad de Congreso, 2023, pp. 150–151).',
    fuenteUrl:
      'https://ediuc.ucongreso.edu.ar/wp-content/uploads/sites/6/2024/05/Malvinas_digital.pags_.2024.ok_.pdf',
  },
]

const MERCHANTS = [
  {
    id: 'm1',
    nombre: 'Einstein Coffee Club',
    logo: '/comercios/einstein-coffee-club.jpeg',
    direccion: '[PENDIENTE]',
    pctCentro: 5,
    lat: null,
    lng: null,
    pub: 'GMOCKMERCHANT1XXXXXXXXXXXXXXXXXXXXXXXXXD',
  },
  {
    id: 'm2',
    nombre: '[COMERCIO 2 PENDIENTE]',
    direccion: '[PENDIENTE]',
    pctCentro: 5,
    lat: null,
    lng: null,
    pub: 'GMOCKMERCHANT2XXXXXXXXXXXXXXXXXXXXXXXXXE',
  },
]

const HUELLAS_POR_VISITA = 10
const COSTO_CANJE = 30
const DESCUENTO_PCT = 10
const DESCUENTO_MAX = 1
const DESCUENTO_MAX_ARS = 2000
const ARS_PER_USDC = 1400
const APORTE_PCT = 5
const PLATFORM_BPS = 200
// VITE_MOCK_REDEEM_MODE=contract devuelve la forma del build por contrato
// (PRD §6); el default sigue siendo 'classic' y la UX mock no cambia.
const REDEEM_MODE = import.meta.env.VITE_MOCK_REDEEM_MODE === 'contract' ? 'contract' : 'classic'
const MOCK_CONTRACT_ID = 'CMOCKROUTESCONTRACTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXZ'

/** @type {Map<string, { onboarded: boolean, huella: number, usdc: number, visits: Array, demoFunded: boolean }>} */
const accounts = new Map()

/** @type {Array<object>} */
const payments = []
const redemptions = []

let txCounter = 0

function delay(ms = 120) {
  return new Promise((r) => setTimeout(r, ms))
}

function err(code, message, status = 400) {
  const e = new Error(message)
  e.apiError = { code, message }
  e.status = status
  throw e
}

function fakeHash() {
  txCounter += 1
  return `mocktx${txCounter.toString(16).padStart(8, '0')}${'a'.repeat(48)}`
}

function fakeXdr(label) {
  // Opaque placeholder; wallet.signXdr is skipped when alreadyOnboarded / mock path uses submit helpers
  return `MOCKXDR:${label}:${Date.now()}`
}

function getAccount(pub) {
  if (!accounts.has(pub)) {
    accounts.set(pub, {
      onboarded: false,
      huella: 0,
      usdc: 0,
      visits: [],
      demoFunded: false,
    })
  }
  return accounts.get(pub)
}

function fmt(n) {
  return Number(n).toFixed(7)
}

function stripStop(s) {
  const { testimonioDe, historia, fuente, fuenteUrl, historiaCorta, historiaLarga, fuentesLugar, ...rest } = s
  return rest
}

export async function getConfig() {
  await delay()
  return {
    network: 'testnet',
    networkPassphrase: 'Test SDF Network ; September 2015',
    usdcMode: 'mock',
    usdcLabel: 'USDC (prueba)',
    usdcAsset: { code: 'USDC', issuer: USDC_ISSUER },
    huellaAsset: { code: 'HUELLA', issuer: ISSUER },
    demoMode: true,
    huellasPorVisita: HUELLAS_POR_VISITA,
    costoCanje: COSTO_CANJE,
    descuentoPct: DESCUENTO_PCT,
    descuentoMaxUsdc: String(DESCUENTO_MAX),
    arsPerUsdc: String(ARS_PER_USDC),
    aportePct: APORTE_PCT,
    descuentoMaxArs: String(DESCUENTO_MAX_ARS),
    explorerTxUrl: 'https://stellar.expert/explorer/testnet/tx/',
    explorerAccountUrl: 'https://stellar.expert/explorer/testnet/account/',
    redeemMode: REDEEM_MODE,
    routesContractId: REDEEM_MODE === 'contract' ? MOCK_CONTRACT_ID : null,
    routeId: 'malvinas-mza',
    platformBps: REDEEM_MODE === 'contract' ? PLATFORM_BPS : null,
    centroLabel: 'Centro de Veteranos (cuenta de demostración)',
    centroPub: CENTRO,
  }
}

export async function getStops() {
  await delay()
  return STOPS.map(stripStop)
}

export async function getStop(id) {
  await delay()
  const s = STOPS.find((x) => x.id === id)
  if (!s) err('NOT_FOUND', 'No encontramos esa parada', 404)
  return { ...s }
}

export async function onboardBuild({ publicKey }) {
  await delay()
  const acc = getAccount(publicKey)
  if (acc.onboarded) return { alreadyOnboarded: true }
  return { xdr: fakeXdr(`onboard:${publicKey}`) }
}

export async function onboardSubmit({ signedXdr }) {
  await delay()
  if (!signedXdr) err('INVALID_INPUT', 'Falta la transacción firmada')
  // Extract pubkey from mock xdr label if present, else mark any recent
  const m = String(signedXdr).match(/onboard:(G[A-Z0-9]+)/)
  const pub = m?.[1]
  if (pub) {
    const acc = getAccount(pub)
    acc.onboarded = true
  } else {
    // Real signed XDR path after mock build: still need a pubkey — callers pass via side channel
    // Scan accounts created but not onboarded and onboard the latest (single-user mock)
    for (const [, acc] of accounts) {
      if (!acc.onboarded) {
        acc.onboarded = true
        break
      }
    }
  }
  return { txHash: fakeHash() }
}

export async function visit(body) {
  await delay()
  const { publicKey, stopId, code, ts, signature } = body
  if (!publicKey || !stopId || !code || !ts || !signature) {
    err('INVALID_INPUT', 'Faltan datos para registrar la visita')
  }
  if (String(code).length < 8) {
    err('INVALID_CODE', 'El código del QR no es válido')
  }
  const stop = STOPS.find((s) => s.id === stopId)
  if (!stop) err('NOT_FOUND', 'No encontramos esa parada', 404)

  const acc = getAccount(publicKey)
  if (!acc.onboarded) err('NOT_ONBOARDED', 'Primero tenés que activar tu recorrido')
  if (acc.visits.some((v) => v.stopId === stopId)) {
    err('ALREADY_VISITED', 'Ya registraste tu visita en este lugar')
  }

  const txHash = fakeHash()
  acc.visits.push({ stopId, txHash, createdAt: Number(ts) || Date.now() })
  acc.huella += HUELLAS_POR_VISITA
  return { txHash, huellas: fmt(acc.huella) }
}

export async function getAccountInfo(pub) {
  await delay()
  if (!accounts.has(pub)) {
    return {
      exists: false,
      onboarded: false,
      huella: '0',
      usdc: '0',
      xlm: '0',
      visits: [],
      demoFunded: false,
    }
  }
  const acc = accounts.get(pub)
  return {
    exists: true,
    onboarded: acc.onboarded,
    huella: fmt(acc.huella),
    usdc: fmt(acc.usdc),
    xlm: '0.0000000',
    visits: [...acc.visits].sort((a, b) => b.createdAt - a.createdAt),
    demoFunded: acc.demoFunded,
  }
}

function buildDesglose({ merchantId, amount, useHuellas, acc }) {
  const merchant = MERCHANTS.find((m) => m.id === merchantId)
  if (!merchant) err('NOT_FOUND', 'No encontramos ese comercio', 404)
  const amt = Number(amount)
  if (!Number.isFinite(amt) || amt <= 0) {
    err('INVALID_INPUT', 'El monto no es válido')
  }

  let discount = 0
  let huellasBurned = 0
  if (useHuellas && acc.huella >= COSTO_CANJE) {
    discount = Math.min((amt * DESCUENTO_PCT) / 100, DESCUENTO_MAX)
    huellasBurned = COSTO_CANJE
  }

  const total = amt - discount
  const pct = merchant.pctCentro / 100
  const toCentro = total * pct
  const toMerchant = total - toCentro

  return {
    amount: fmt(amt),
    discount: fmt(discount),
    total: fmt(total),
    toMerchant: fmt(toMerchant),
    toCentro: fmt(toCentro),
    huellasBurned,
    pctCentro: merchant.pctCentro,
    merchant: { id: merchant.id, nombre: merchant.nombre, logo: merchant.logo || null },
  }
}

/** Pending pays keyed by a short id embedded in mock xdr */
const pendingPays = new Map()

export async function payBuild({ publicKey, merchantId, amount, ref, useHuellas }) {
  await delay()
  if (!ref || String(ref).length < 4) err('INVALID_INPUT', 'Falta la referencia de cobro')
  const acc = getAccount(publicKey)
  if (!acc.onboarded) err('NOT_ONBOARDED', 'Primero tenés que activar tu recorrido')

  const desglose = buildDesglose({
    merchantId,
    amount,
    useHuellas: Boolean(useHuellas),
    acc,
  })

  if (Number(desglose.total) > acc.usdc) {
    err('INSUFFICIENT_BALANCE', 'No tenés saldo suficiente')
  }

  const id = `pay:${publicKey}:${ref}:${Date.now()}`
  pendingPays.set(id, { publicKey, merchantId, amount, ref, useHuellas: Boolean(useHuellas), desglose })
  return { xdr: fakeXdr(id), desglose }
}

export async function paySubmit({ signedXdr }) {
  await delay()
  if (!signedXdr) err('INVALID_INPUT', 'Falta la transacción firmada')

  let entry = null
  let key = null
  for (const [k, v] of pendingPays) {
    if (String(signedXdr).includes(k) || String(signedXdr).includes(v.ref)) {
      entry = v
      key = k
      break
    }
  }
  // Fallback: last pending for single-user mock after real XDR sign attempt
  if (!entry && pendingPays.size) {
    const last = [...pendingPays.entries()].at(-1)
    key = last[0]
    entry = last[1]
  }
  if (!entry) err('INVALID_INPUT', 'No encontramos el pago pendiente')

  const acc = getAccount(entry.publicKey)
  const desglose = entry.desglose
  if (Number(desglose.total) > acc.usdc) {
    err('INSUFFICIENT_BALANCE', 'No tenés saldo suficiente')
  }

  acc.usdc -= Number(desglose.total)
  if (desglose.huellasBurned > 0) {
    acc.huella = Math.max(0, acc.huella - desglose.huellasBurned)
  }

  const txHash = fakeHash()
  payments.unshift({
    txHash,
    ref: entry.ref,
    pubkey: entry.publicKey,
    amount: desglose.amount,
    discount: desglose.discount,
    toMerchant: desglose.toMerchant,
    toCentro: desglose.toCentro,
    huellasBurned: desglose.huellasBurned,
    createdAt: Date.now(),
    merchantId: entry.merchantId,
    nombre: desglose.merchant.nombre,
  })
  pendingPays.delete(key)
  return { txHash, desglose }
}

const pendingRedemptions = new Map()

export async function redeemBuild({ publicKey, merchantId, amountArs, ref }) {
  await delay()
  if (!ref || String(ref).length < 4) err('INVALID_INPUT', 'Falta la referencia del canje')
  if (redemptions.some((r) => r.merchantId === merchantId && r.ref === ref)) {
    err('ALREADY_PAID', 'Este canje ya fue hecho. Pedile al comercio un canje nuevo.', 409)
  }
  const merchant = MERCHANTS.find((m) => m.id === merchantId)
  if (!merchant) err('NOT_FOUND', 'No encontramos ese comercio', 404)
  const acc = getAccount(publicKey)
  if (!acc.onboarded) err('NOT_ONBOARDED', 'Primero tenés que activar tu recorrido')
  if (acc.huella < COSTO_CANJE) err('INSUFFICIENT_BALANCE', 'Todavía no tenés las Huellas necesarias para canjear')
  const amount = Number(amountArs)
  if (!Number.isFinite(amount) || amount <= 0) err('INVALID_INPUT', 'El monto en pesos no es válido')
  const discount = Math.min((amount * DESCUENTO_PCT) / 100, DESCUENTO_MAX_ARS)
  const total = amount - discount
  const aporte = Math.floor(((total * APORTE_PCT) / 100 / ARS_PER_USDC) * 1e7) / 1e7
  if (aporte <= 0) err('INVALID_INPUT', 'El monto es demasiado bajo para calcular el aporte')
  const desglose = {
    amountArs: amount.toFixed(2),
    discountArs: discount.toFixed(2),
    totalArs: total.toFixed(2),
    aporteUsdc: aporte.toFixed(7),
    arsPerUsdc: String(ARS_PER_USDC),
    aportePct: APORTE_PCT,
    huellasBurned: COSTO_CANJE,
    merchant: { id: merchant.id, nombre: merchant.nombre },
  }
  const id = `redeem:${publicKey}:${ref}:${Date.now()}`
  pendingRedemptions.set(id, { publicKey, merchantId, amountArs, ref, desglose })
  if (REDEEM_MODE === 'contract') {
    // Misma forma que /api/redeem/build en modo contrato: paid (lo que paga
    // el visitante, en USDC) y la comisión de plataforma del desglose real.
    const paid = Math.floor((total / ARS_PER_USDC) * 1e7) / 1e7
    const fee = Math.floor(((paid * PLATFORM_BPS) / 10000) * 1e7) / 1e7
    desglose.paidUsdc = paid.toFixed(7)
    desglose.feeUsdc = fee.toFixed(7)
    desglose.routeId = 'malvinas-mza'
    return { mode: 'contract', authEntry: `MOCKAUTH:${id}`, validUntilLedger: 999_999_999, desglose }
  }
  return { xdr: fakeXdr(id), desglose }
}

export async function redeemSubmit({ signedXdr, signedAuthEntry }) {
  await delay()
  const signed = signedAuthEntry || signedXdr
  let entry = null
  let key = null
  for (const [k, v] of pendingRedemptions) {
    if (String(signed).includes(k) || String(signed).includes(v.ref)) {
      entry = v
      key = k
      break
    }
  }
  if (!entry && pendingRedemptions.size) {
    const last = [...pendingRedemptions.entries()].at(-1)
    key = last[0]
    entry = last[1]
  }
  if (!entry) err('INVALID_INPUT', 'No encontramos el canje pendiente')
  const acc = getAccount(entry.publicKey)
  if (acc.huella < COSTO_CANJE) err('INSUFFICIENT_BALANCE', 'Todavía no tenés las Huellas necesarias para canjear')
  acc.huella -= COSTO_CANJE
  const txHash = fakeHash()
  redemptions.unshift({
    txHash,
    ref: entry.ref,
    pubkey: entry.publicKey,
    merchantId: entry.merchantId,
    amountArs: entry.desglose.amountArs,
    discountArs: entry.desglose.discountArs,
    aporteUsdc: entry.desglose.aporteUsdc,
    huellasBurned: COSTO_CANJE,
    // Campos aditivos del modo contrato (null en clásico, como la API real).
    contributionUsdc: REDEEM_MODE === 'contract' ? entry.desglose.aporteUsdc : null,
    feeUsdc: REDEEM_MODE === 'contract' ? entry.desglose.feeUsdc : null,
    paidUsdc: REDEEM_MODE === 'contract' ? entry.desglose.paidUsdc : null,
    routeId: REDEEM_MODE === 'contract' ? entry.desglose.routeId : null,
    createdAt: Date.now(),
  })
  pendingRedemptions.delete(key)
  return { txHash, desglose: entry.desglose }
}

export async function getMerchants() {
  await delay()
  return MERCHANTS.map((m) => ({ ...m }))
}

export async function getMerchantRedemptions(id, since) {
  await delay()
  let list = redemptions.filter((r) => r.merchantId === id)
  if (since) list = list.filter((r) => r.createdAt >= Number(since))
  return list.map(({ merchantId, ...rest }) => rest)
}

export async function getMerchantPayments(id, since) {
  await delay()
  let list = payments.filter((p) => p.merchantId === id)
  if (since) list = list.filter((p) => p.createdAt >= Number(since))
  return list.map(({ merchantId, nombre, ...rest }) => rest)
}

export async function getTransparencia() {
  await delay()
  const porMap = new Map()
  for (const p of payments) {
    const cur = porMap.get(p.merchantId) || {
      merchantId: p.merchantId,
      nombre: p.nombre,
      totalCentro: 0,
      pagos: 0,
    }
    cur.totalCentro += Number(p.toCentro)
    cur.pagos += 1
    porMap.set(p.merchantId, cur)
  }
  const totalCentro = payments.reduce((s, p) => s + Number(p.toCentro), 0)
  // Misma forma aditiva que el backend en REDEEM_MODE=contract (PRD §5.4).
  const contract = REDEEM_MODE === 'contract' ? mockContractBlock() : undefined
  return {
    ...(contract ? { contract } : {}),
    totalCentro: fmt(totalCentro),
    pagos: payments.length,
    porComercio: [...porMap.values()].map((c) => ({
      ...c,
      totalCentro: fmt(c.totalCentro),
    })),
    lista: payments.map((p) => ({
      txHash: p.txHash,
      merchantId: p.merchantId,
      nombre: p.nombre,
      toCentro: p.toCentro,
      createdAt: p.createdAt,
    })),
    centroPub: CENTRO,
    onChain: {
      source: 'horizon',
      balanceUsdc: fmt(totalCentro),
      totalRecibido: fmt(totalCentro),
      pagos: payments.length,
      lista: payments.map((p) => ({
        txHash: p.txHash,
        amount: p.toCentro,
        from: p.pubkey,
        createdAt: p.createdAt,
      })),
      fetchedAt: Date.now(),
    },
    revocaciones: [],
  }
}

// Bloque `contract` del endpoint de transparencia en modo contrato: totales por
// ruta, comisión de plataforma y últimos canjes como los entregaría el indexador
// de eventos real (ver doc/API_CONTRACT.md → GET /api/transparencia).
function mockContractBlock() {
  const byRoute = new Map()
  for (const r of redemptions) {
    const routeId = r.routeId || 'malvinas-mza'
    const cur = byRoute.get(routeId) || { routeId, beneficiary: CENTRO, contribution: 0, redemptions: 0 }
    cur.contribution += Number(r.contributionUsdc || r.aporteUsdc || 0)
    cur.redemptions += 1
    byRoute.set(routeId, cur)
  }
  const feeTotal = redemptions.reduce((s, r) => s + Number(r.feeUsdc || 0), 0)
  return {
    contractId: MOCK_CONTRACT_ID,
    contractUrl: `https://stellar.expert/explorer/testnet/contract/${MOCK_CONTRACT_ID}`,
    routes: [...byRoute.values()].map((r) => ({
      routeId: r.routeId,
      beneficiary: r.beneficiary,
      totalContributionUsdc: fmt(r.contribution),
      redemptions: r.redemptions,
    })),
    platformFeeUsdc: fmt(feeTotal),
    redemptions: redemptions.map((r) => {
      const merchant = MERCHANTS.find((m) => m.id === r.merchantId)
      return {
        txHash: r.txHash,
        ledger: 1234567,
        createdAt: r.createdAt,
        routeId: r.routeId || 'malvinas-mza',
        visitor: `${r.pubkey.slice(0, 10)}…${r.pubkey.slice(-8)}`,
        merchant: merchant?.pub || r.merchantId,
        merchantName: merchant?.nombre || null,
        paidUsdc: r.paidUsdc || '0.0000000',
        contributionUsdc: r.contributionUsdc || r.aporteUsdc,
        feeUsdc: r.feeUsdc || '0.0000000',
        beneficiary: CENTRO,
      }
    }),
    beneficiaryChanges: [],
    source: 'contract-events',
    lastIndexedLedger: 1234567,
  }
}

export async function demoFund({ publicKey }) {
  await delay()
  const acc = getAccount(publicKey)
  if (!acc.onboarded) err('NOT_ONBOARDED', 'Primero tenés que activar tu recorrido')
  if (acc.demoFunded) err('ALREADY_FUNDED', 'Ya cargaste el saldo de prueba', 409)
  acc.usdc += 5
  acc.demoFunded = true
  return { txHash: fakeHash(), amount: '5' }
}

/** Mark account onboarded without real XDR (used by api.js mock onboard helper) */
export function mockMarkOnboarded(publicKey) {
  getAccount(publicKey).onboarded = true
}
