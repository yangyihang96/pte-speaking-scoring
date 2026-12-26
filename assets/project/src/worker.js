// Worker 入口：登录、题目、打分接口。页面和图片是静态文件，由 ASSETS 直接给，不经过这里。
import { HttpError, json } from './lib/http.js';
import { getAccount, login, logout } from './lib/auth.js';
import { createScoringApi } from './scoring/api.js';
import { engineOf } from './scoring/versions.js';
import { findTask, publicTasks } from './materials.js';
import { isLocalMock, mockAccount, mockEnv, mockFetch } from './dev/mock-providers.js';

const loadImage = (task, env, request) => env.ASSETS.fetch(new Request(new URL(task.image, request.url)));
const live = createScoringApi({ getAccount, findTask, loadImage });
// npm run demo 用：供应商全是假的，不花钱，也不用登录。只认 localhost，部署后打不开。
const mock = createScoringApi({ getAccount: mockAccount, findTask, loadImage, fetchImpl: mockFetch });

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url), mocked = isLocalMock(request, env);
    try {
      if (live.isScoringPath(pathname)) return await (mocked ? mock.handle(request, mockEnv(env), ctx) : live.handle(request, env, ctx));
      if (pathname === '/api/login' && request.method === 'POST') return await login(request, env);
      if (pathname === '/api/logout' && request.method === 'POST') return logout(request);
      if (pathname === '/api/tasks' && request.method === 'GET') {
        if (!mocked && !await getAccount(request, env)) throw new HttpError(401, '请先登录。');
        return json({ tasks: publicTasks({ samples: mocked }), mock: mocked, engine: engineOf(env) });
      }
      return json({ error: 'Not Found' }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error('unexpected error', error);
      return json({ error: '服务出错了，请稍后再试。' }, 500);
    }
  },
};
