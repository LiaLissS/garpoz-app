// Configuración de la base compartida de GarPoz (proyecto Supabase de producción).
// La clave incluida es la clave pública "publishable"; la protección real la da la clave del espacio (roomKey).
export const DEFAULT_CLOUD_CONFIG = {
  url: 'https://jpbrjsgwbhmvnhmolutn.supabase.co',
  anonKey: 'sb_publishable_C17-8KKQG11YC0LbALWKag_wUl6_0sc',
  roomId: 'gp-_5WtawG9m67x',
  roomKey: 'LGFWDTcfMli5jWU41l5BNEJi9Uaxg7mR',
} as const
