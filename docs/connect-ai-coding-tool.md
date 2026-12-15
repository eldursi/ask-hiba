# Ask the docs from an AI coding tool (test gateway)

Until the platform team sets up the company MCP gateway, you can reach the docs assistant from an AI
coding tool (Claude Code, Cursor, Kiro) through this test gateway. The steps are in [Connect](#connect).

MCP (Model Context Protocol) is a standard way for AI tools to call outside tools. The test gateway is a
dev-only MCP endpoint in front of the query API. It is an Amazon Bedrock AgentCore Gateway, and it speaks MCP
version `2025-03-26` only. It offers 1 tool, `ask_the_docs`, with 1 input, `text`.

## How the gateway reaches the documents

The gateway passes the question on to the query API:

1. The coding tool calls `ask_the_docs` on the AgentCore Gateway.
2. The gateway sends the question to the API Gateway REST API at `POST /query`.
3. The query Lambda embeds the question and searches the S3 Vectors index directly.
4. The answer path applies its grounding checks and returns an answer with citations, or a refusal.

The Bedrock Knowledge Base indexes the source documents into S3 Vectors, but the gateway does not call the
Knowledge Base directly. The API path also applies the existing audit, freshness and
question-limit controls.

A company gateway could expose the same `POST /query` endpoint. However, its authentication and corpus access
require an approved company design, and the test gateway is not that production design.

AWS also supports a direct AgentCore Gateway Knowledge Base target. AWS limits that target to managed
Knowledge Bases ([AWS documentation](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-gateway-target.html)).
This system uses a `VECTOR` Knowledge Base, so that target does not apply to the current design.

Where it lives:

| What | Where |
|---|---|
| Gateway construct | `infra/constructs/mcp-gateway-construct.ts` |
| Retrieval code | `src/implementations/s3vectors/hybrid-retrieval.ts` |
| Decision | [D-207](decision-log.md#d-207) |

## Connect

The gateway exists only when a developer deploys it with `--context mcpGateway=true`. Its URL is the stack
output of `RagRetrievalStack` whose key starts with `McpGatewayGatewayUrl`. We read it with this command and use it as `<URL>` below:

```bash
aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'McpGatewayGatewayUrl')].OutputValue" --output text
```

If the command prints nothing, no gateway exists in that account. Ask a developer to deploy it
(see [Deploy and remove](#deploy-and-remove-developer)).

**Claude Code.**

1. Run `claude mcp add --transport http rag-docs <URL>`. Add `--scope user` to use it in all projects.
2. Start a new session and run `/mcp`. The server `rag-docs` must show Connected.
3. Ask a question about the docs. Claude Code calls `ask_the_docs`.
4. To remove it, run `claude mcp remove rag-docs -s local`.

**Cursor.** Put this in `.cursor/mcp.json`. The owner has not tested Cursor `[VERIFY: needs a test in Cursor]`.

```json
{ "mcpServers": { "rag-docs": { "url": "<URL>" } } }
```

**Kiro.** Put the same JSON in `.kiro/settings/mcp.json`. The Kiro docs give this path and a `url` field for a remote server (Kiro docs: MCP configuration, https://kiro.dev/docs/mcp/configuration/). The owner has not tested Kiro `[VERIFY: needs a test in Kiro]`.

## Limits

- Dev only. A production build refuses the gateway.
- There is no sign-in. Anyone with the URL can ask. This is the same accepted risk as API mode `none`.
- Each question that reaches the model counts toward the daily cap and costs Bedrock money, also when the answer is a refusal. A Content pause or a Spend stop rejects a question before it is counted.
- An API 4xx error comes back as a generic `isError` result: "An internal error occurred".
- Dev imports from a source mock, not from a real GitLab or Confluence.
  The sync schedules are off in dev, so answers can show `stale: true`.
- The gateway also lists its own search tool, `x_amz_bedrock_agentcore_search`. Ignore it.
- The test gateway is temporary. When the company gateway exists, the team hands over to it and removes the test gateway.

Where it lives:

| What | Where |
|---|---|
| API mode `none` | [ADR-0019](adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md) |
| Daily cap (dev value) and the dev source mock | [where it runs](system/system-map.md#where-it-runs) |
| Hand-over ticket | `03-hand-over-to-company-gateway` |

## Deploy and remove (developer)

See [Dev account from a laptop](deploy-dev-from-a-laptop.md#test-mcp-gateway-optional).
