import { HttpErrorResponse } from '@angular/common/http';
import { ProblemDetails, problemDetailsSchema } from '@platin/contracts';

/** User-facing messages for stable error codes. */
const MESSAGES: Record<string, string> = {
  VALIDATION_FAILED: 'Revisá los datos ingresados.',
  INVALID_CREDENTIALS: 'El email o la contraseña no son correctos.',
  EMAIL_TAKEN: 'Ya existe una cuenta con ese email.',
  TOO_MANY_REQUESTS: 'Demasiados intentos. Esperá un minuto y probá de nuevo.',
  NOT_FOUND: 'No encontramos lo que buscabas.',
  CARD_STATEMENT_CLOSED: 'El resumen ya está cerrado y no se puede modificar.',
  PREVIOUS_STATEMENT_NOT_AVAILABLE:
    'Ese resumen ya no está disponible para cargar la cuota. Elegí el resumen abierto.',
  PAYMENT_EXCEEDS_PENDING: 'El pago es mayor que lo que queda por pagar del resumen.',
  AMOUNT_TOO_LARGE: 'El monto es demasiado grande.',
  PAYLOAD_TOO_LARGE: 'Lo que querés guardar es demasiado largo.',
  ACCOUNT_SUSPENDED: 'Tu cuenta está suspendida. Si creés que es un error, escribinos.',
  REGISTRATION_CLOSED: 'Por ahora el registro está cerrado.',
  ADMIN_SELF_ACTION: 'No podés hacer eso con tu propia cuenta.',
  CONFIRMATION_MISMATCH: 'El email no coincide con el del usuario.',
  PLAN_LIMIT_REACHED: 'Llegaste al límite de tu plan.',
  FEATURE_NOT_IN_PLAN: 'Tu plan no incluye esta funcionalidad.',
  PLAN_REQUEST_PENDING: 'Ya tenés una solicitud esperando respuesta.',
  PLAN_ALREADY_ACTIVE: 'Ese ya es tu plan.',
  PLAN_IS_DEFAULT: 'El plan por defecto no se puede archivar.',
  PLAN_KEY_TAKEN: 'Ya existe un plan con esa clave.',
  PLAN_ARCHIVED: 'El plan está archivado.',
  PLAN_REQUEST_DECIDED: 'La solicitud ya fue respondida.',
  FORBIDDEN: 'No tenés permiso para hacer eso.',
  ALIAS_TAKEN: 'Ese nombre ya lo usa otra cuenta o tarjeta.',
  RULE_EXISTS: 'Ya tenés una regla con ese texto.',
  CURRENCY_NOT_ENABLED: 'Esa moneda no está activada. Activala desde tu perfil, en "Monedas".',
  CURRENCY_IN_USE:
    'No podés desactivar esa moneda: la usa una cuenta, una reserva, un fijo o una meta activa. Tu historial se conserva.',
  EXCHANGE_RATE_REQUIRED: 'Todavía no tenemos la cotización de esa moneda: cargala a mano.',
  FIXED_HAS_HISTORY: 'Ese fijo ya generó movimientos o consumos: finalizalo en lugar de borrarlo.',
  // Investment valuations (INV-03, 04, 16; issue #25).
  VALUATION_SAME_DAY: 'Ya cargaste un valor para ese día.',
  VALUATION_NOT_LATEST:
    'Ya hay un valor cargado en una fecha posterior. Elegí esa fecha o una más nueva.',
  VALUATION_IN_FUTURE: 'La fecha no puede ser futura.',
  VALUATION_AUTOMATIC: 'Esta inversión se valúa sola con su precio: no se carga a mano.',
  // Sign-in with providers (AUTH-06 to 08); they arrive as /ingresar?error=CODE.
  ACCOUNT_EXISTS_LINK_REQUIRED:
    'Ya tenés una cuenta con ese email. Ingresá con tu contraseña y vinculá Google desde tu perfil.',
  EMAIL_NOT_VERIFIED: 'Tu cuenta de Google no tiene el email verificado.',
  OAUTH_CANCELLED: 'Cancelaste el ingreso. Probá de nuevo cuando quieras.',
  OAUTH_STATE_INVALID: 'El ingreso venció o se abrió en otra pestaña. Probá de nuevo.',
  OAUTH_FAILED: 'No pudimos completar el ingreso con Google. Probá de nuevo.',
  OAUTH_PROVIDER_DISABLED: 'Esa forma de ingreso no está disponible.',
  LINK_TICKET_INVALID: 'El vínculo venció. Tocá "Vincular" de nuevo.',
  LINK_SESSION_MISMATCH:
    'Para vincular Google tenés que estar con tu sesión abierta en este navegador. Tocá "Vincular" desde tu perfil.',
  IDENTITY_IN_USE: 'Esa cuenta de Google ya está vinculada a otro usuario de platin.',
  PROVIDER_ALREADY_LINKED: 'Ya tenés otra cuenta de Google vinculada.',
  LAST_SIGN_IN_METHOD: 'Es tu única forma de ingresar: no la podés desvincular.',
  PASSWORD_ALREADY_SET: 'Tu cuenta ya tiene contraseña.',
  SESSION_INVALID: 'No pudimos iniciar tu sesión. Ingresá de nuevo.',
  SERVICE_UNAVAILABLE: 'El servidor no está disponible. Probá de nuevo en un rato.',
};

const FALLBACK = 'Algo salió mal. Probá de nuevo.';
const OFFLINE = 'No hay conexión con el servidor.';

export function problemOf(error: unknown): ProblemDetails | undefined {
  if (!(error instanceof HttpErrorResponse)) return undefined;
  const parsed = problemDetailsSchema.safeParse(error.error);
  return parsed.success ? parsed.data : undefined;
}

/** Message for a code that arrived in the URL (`?error=CODE`); null when there is none. */
export function messageForCode(code: string | undefined): string | null {
  if (!code) return null;
  return MESSAGES[code] ?? FALLBACK;
}

/** Message to show for any error coming from the API. */
export function errorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse && error.status === 0) return OFFLINE;
  const problem = problemOf(error);
  return (problem && MESSAGES[problem.code]) ?? FALLBACK;
}
