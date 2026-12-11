import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  try {
    // Le code serveur TypeScript est précompilé par esbuild au build Vercel.
    // L'import dynamique permet de capturer aussi les erreurs de chargement du bundle.
    const bundledHandlerPath = '../dist-server/api-handler.js';
    const { default: serverlessHandler } = await import(bundledHandlerPath);
    return await serverlessHandler(req, res);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
        ? (err as { code: string }).code
        : undefined;
    const safeMessage = error.message
      .replace(/(postgres(?:ql)?:)[^@\\s]+@/gi, '$1[REDACTED]@')
      .replace(/((?:password|pwd)=)[^&\\s]+/gi, '$1[REDACTED]');
    console.error('[api] Startup initialization failed', {
      name: error.name,
      code,
      message: safeMessage,
    });
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: 'Service temporairement indisponible.' }));
    }
  }
}
