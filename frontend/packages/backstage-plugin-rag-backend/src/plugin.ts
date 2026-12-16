import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { createRouter } from './router';

/**
 * The `rag` backend plugin: `POST /api/rag/query` and `POST /api/rag/feedback` forward a signed-in
 * user's request to the RAG API at `rag.apiBaseUrl`.
 *
 * It adds no auth policy: Backstage's default (a user or service credential) stays, and each route
 * then accepts only a user credential.
 */
export const ragPlugin = createBackendPlugin({
  pluginId: 'rag',
  register(env) {
    env.registerInit({
      deps: {
        httpRouter: coreServices.httpRouter,
        httpAuth: coreServices.httpAuth,
        userInfo: coreServices.userInfo,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
      },
      async init({ httpRouter, httpAuth, userInfo, config, logger }) {
        httpRouter.use(createRouter({ httpAuth, userInfo, logger, config }));
      },
    });
  },
});
