import { agentBlockSchema, agentCellSchema, agentPathSchema } from '@platin/contracts';
import { z } from 'zod';
import { type UiTool, uiTool } from './tool';

const tableInput = z.object({
  title: z.string().max(80).nullable().default(null),
  columns: z
    .array(z.object({ label: z.string().max(40), align: z.enum(['start', 'end']).default('start') }))
    .min(1)
    .max(6),
  rows: z.array(z.array(agentCellSchema).min(1).max(6)).min(1).max(60),
});

/** How the answer shows lists, screens and options (AGT-02, 03, 06). */
export const UI_TOOLS: UiTool[] = [
  uiTool({
    name: 'mostrar_tabla',
    description:
      'Muestra una tabla debajo de tu respuesta. Usala para listas de más de 3 elementos (movimientos, cuotas, compromisos). Celdas: {type:"text",value}, {type:"money",amount:"1234.50",currency:"ARS"} o {type:"date",value:"YYYY-MM-DD"}. Los montos van alineados a la derecha (align "end").',
    input: tableInput,
    run: (_context, input) =>
      agentBlockSchema.parse({ kind: 'table', ...input, rows: input.rows.map((row) => row.slice(0, input.columns.length)) }),
  }),
  uiTool({
    name: 'llevar_a_pantalla',
    description:
      'Agrega un botón que lleva a una pantalla de la app (por ejemplo /app/fijos, /app/tarjetas, /app/perfil). Usá la pantalla que indica la ayuda.',
    input: z.object({ label: z.string().trim().min(1).max(60), path: agentPathSchema }),
    run: (_context, input) => ({ kind: 'link', label: input.label, path: input.path }),
  }),
  uiTool({
    name: 'ofrecer_opciones',
    description:
      'Cuando falta un dato y hay pocas respuestas posibles (qué cuenta, qué tarjeta, qué categoría), ofrecelas como botones. La persona toca una y te llega como mensaje.',
    input: z.object({ options: z.array(z.string().trim().min(1).max(60)).min(1).max(6) }),
    run: (_context, input) => ({ kind: 'choices', options: input.options }),
  }),
];
