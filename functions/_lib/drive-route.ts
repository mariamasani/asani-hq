// /t/:id (thumbnail), /v/:id (video) and /f/:id (original file) for Drive links, as in the feed worker.
// Only for signed-in people; Drive keys saved in Settings are used.
import { type Env, sessionUser } from './core';
import { withCredentials } from './credentials';
import { driveFile, driveThumb } from './feed';

export function driveRoute(kind: 't' | 'v' | 'f'): PagesFunction<Env> {
  return async ({ request, env, params }) => {
    const id = String(params.id || '');
    if (!/^[\w-]{10,}$/.test(id)) return new Response('Not found', { status: 404 });
    if (!(await sessionUser(env, request))) return new Response('Sign in to see this.', { status: 401 });
    const e = await withCredentials(env);
    try {
      return kind === 't' ? await driveThumb(id, new URL(request.url), e) : await driveFile(id, request, e);
    } catch (err: any) {
      return new Response(err.message || 'Something went wrong', { status: 500 });
    }
  };
}
