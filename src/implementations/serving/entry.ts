// Lambda entry point for the serving REST API. Wires the production app from env at cold start and
// dispatches on the API Gateway resource: POST /feedback -> the feedback handler, everything else
// -> the /query handler. The AWS clients make no calls until a request arrives.
import { createProductionApp } from '../../compose.js';
import {
  makeQueryHandler,
  makeFeedbackHandler,
  type ApiGatewayProxyEvent,
  type LambdaInvocationContext,
} from './lambda-handler.js';

const app = createProductionApp();
const browserPolicy = { trustedOrigins: app.trustedOrigins };
// In secret-header mode both routes require the shared secret header; in mode `none` sharedSecret is undefined.
const queryHandler = makeQueryHandler(app.answerPath, app.auditLog, browserPolicy, app.sharedSecret);
const feedbackHandler = makeFeedbackHandler(app.feedback, browserPolicy, app.sharedSecret);

export const handler = (event: ApiGatewayProxyEvent, context: LambdaInvocationContext) =>
  event.resource === '/feedback' ? feedbackHandler(event) : queryHandler(event, context);
