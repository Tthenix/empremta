// Mapa de errores del contrato empremta-routes a mensajes en español.
// Los discriminantes (1..11) son estables y los consume el backend (PRD §3.5,
// §5.2): nunca reordenar ni renumerar. Fuente: contracts/empremta-routes/src/lib.rs.

export const ROUTE_CONTRACT_ERRORS = {
  1: 'El contrato ya estaba inicializado',
  2: 'No autorizado: falta la firma del administrador del contrato',
  3: 'La ruta ya existe',
  4: 'La ruta no existe',
  5: 'La ruta está inactiva',
  6: 'El comercio no está habilitado en esa ruta',
  7: 'El monto no es válido (tiene que ser mayor a 0 y no superar el tope)',
  8: 'El porcentaje en puntos básicos supera el tope permitido por el contrato',
  9: 'Esa referencia ya fue usada por el comercio',
  10: 'La ruta no tiene sucesor definido',
  11: 'No hay un admin pendiente: primero hay que proponerlo con propose_admin'
};

// Extrae el código de error del contrato de un mensaje de simulación/envío
// (formato RPC: "Error(Contract, #N)") y devuelve { code, message } o null.
export function contractErrorFromMessage(text) {
  const match = String(text || '').match(/Error\(Contract, #(\d+)\)/);
  if (!match) return null;
  const code = Number(match[1]);
  return { code, message: ROUTE_CONTRACT_ERRORS[code] || `Error de contrato #${code}` };
}

// Mensaje legible para un error que puede venir de la simulación o del submit.
// Devuelve el mensaje mapeado si es un error de contrato conocido; si no, el
// mensaje original.
export function describeContractError(err) {
  const text = err?.message || String(err);
  const contractError = contractErrorFromMessage(text);
  return contractError ? `${contractError.message} (código ${contractError.code})` : text;
}
