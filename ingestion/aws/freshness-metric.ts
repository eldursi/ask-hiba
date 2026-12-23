// The freshness heartbeat, after the commit. The commit already decided the result, so a
// failure here is logged as a monitoring failure and changes nothing else.
import { PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import type { SendClient } from './send-client.js';

/** Publish 1 count on `<namespace>/<name>` for `source`. Returns false (and logs) when CloudWatch fails. */
export const publishFreshness = async (
  cloudwatch: SendClient,
  namespace: string,
  name: string,
  source: string,
): Promise<boolean> => {
  try {
    await cloudwatch.send(
      new PutMetricDataCommand({
        Namespace: namespace,
        MetricData: [{ MetricName: name, Dimensions: [{ Name: 'Source', Value: source }], Value: 1, Unit: 'Count' }],
      }),
    );
  } catch (error) {
    // The term ASK_HIBA_SYNC_METRIC_FAILED starts the line so a log search finds it; no metric filter reads it.
    console.error(
      `ASK_HIBA_SYNC_METRIC_FAILED ${source}: the last complete sync is committed; the ${name} metric is not`,
      error,
    );
    return false;
  }
  return true;
};
