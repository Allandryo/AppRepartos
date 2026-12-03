export const MAX_PROTESIS = 10;

export function cantidadValida(cantidad) {
  return Number.isInteger(cantidad) && cantidad >= 1 && cantidad <= MAX_PROTESIS;
}
