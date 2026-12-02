import type { ExportProblem } from '@/data/personal-export';

export const exportProblemMessages: Record<ExportProblem, string> = {
  cancelled: 'No se confirmó tu identidad, así que no se preparó el archivo.',
  'rate-limited': 'Pediste demasiadas exportaciones. Espera un momento y vuelve a intentarlo.',
  unavailable: 'No se pudo preparar el archivo ahora. Revisa tu conexión e inténtalo de nuevo.',
  session: 'Tu sesión terminó. Inicia sesión de nuevo para exportar tus datos.',
  'invalid-response': 'La respuesta del servidor no tiene el formato esperado. No se guardó nada.',
  storage:
    'No se pudo guardar el archivo en este dispositivo. Libera espacio e inténtalo de nuevo.',
  failed: 'No se pudo preparar el archivo. Inténtalo de nuevo.',
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
