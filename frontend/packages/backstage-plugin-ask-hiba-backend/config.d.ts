export interface Config {
  /** Settings for the `ask-hiba` backend plugin (@internal/plugin-ask-hiba-backend). Backend only. */
  askHiba: {
    /**
     * The ask-hiba query API base URL: the `QueryApiEndpoint` stack output, including the `/prod`
     * stage path. The plugin calls `<apiBaseUrl>/query` and `<apiBaseUrl>/feedback`.
     */
    apiBaseUrl: string;
    /**
     * How long the plugin waits for the ask-hiba API, in milliseconds. The default is 35000.
     * A value below 1 stops the plugin at start.
     */
    timeoutMs?: number;
  };
}
