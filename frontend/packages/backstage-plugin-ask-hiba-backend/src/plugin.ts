import { coreServices, createBackendPlugin } from '@backstage/backend-plugin-api';
import { createRouter } from './router';

/**
 * The `ask-hiba` backend plugin: `POST /api/ask-hiba/query` and `POST /api/ask-hiba/feedback` forward a signed-in
 * user's request to the ask-hiba API at `askHiba.apiBaseUrl`.
 *
 * It adds no auth policy: Backstage's default (a user or service credential) stays, and each route
 * then accepts only a user credential.
 */
export const askHibaPlugin = createBackendPlugin({
  pluginId: 'ask-hiba',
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
