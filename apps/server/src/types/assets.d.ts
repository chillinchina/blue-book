declare module "*.sql" {
  const content: string;
  export default content;
}

declare module "cloudflare:node" {
  export function httpServerHandler(server: unknown): {
    fetch(request: Request, env?: unknown, ctx?: unknown): Promise<Response>;
  };
  export function handleAsNodeRequest(port: number, request: Request): Promise<Response>;
}

declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
