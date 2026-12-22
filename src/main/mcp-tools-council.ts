export const COUNCIL_TOOL = { inputSchema: { properties: { action: { enum: [] as string[] } } } };
export const councilTools = (_deps: unknown) => [{ handler: async (..._args: unknown[]) => ({ text: JSON.stringify({ ok: false, error: 'the council tool is not built' }), isError: true }) }];
