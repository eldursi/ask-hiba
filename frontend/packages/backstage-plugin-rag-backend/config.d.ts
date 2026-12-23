export interface Config {
  /** Settings for the `rag` backend plugin (@internal/plugin-rag-backend). Backend only. */
  rag: {
    /**
     * The RAG query API base URL: the `QueryApiEndpoint` stack output, including the `/prod`
     * stage path. The plugin calls `<apiBaseUrl>/query` and `<apiBaseUrl>/feedback`.
     */
    apiBaseUrl: string;
    /**
     * How long the plugin waits for the RAG API, in milliseconds. The default is 35000.
     * A value below 1 stops the plugin at start.
     */
    timeoutMs?: number;
  };
}
