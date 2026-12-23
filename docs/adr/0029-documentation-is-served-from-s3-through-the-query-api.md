# ADR-0029: Documentation is served from S3 through the query API

- **Status:** accepted
- **Date:** 2026-12-23
- **Decision:** The retrieval stack serves optional public documentation from a private S3 bucket through its regional REST API.
- **Decided by:** Hiba Eldursi

## Context

HIBA needs a documentation address alongside its question API without a custom domain. The documentation consists of generated HTML, scripts, styles, images and fonts. A separate distribution adds a second endpoint and deployment unit.

A documentation page requests several assets at once. Applying the question method's throttle to those requests prevents the page from loading reliably. Browsers also choose their own Accept headers for binary assets, so matching only the response's media type does not establish correct delivery.

API Gateway charges for requests and data transfer, and S3 charges for object reads and storage. There is no edge cache. Documentation and question traffic share the account's regional API Gateway capacity and the API's public exposure.

## Decision

The retrieval stack optionally uploads the built documentation to a private S3 bucket. API Gateway reads objects through a role with only GetObject permission on that bucket. The entry path redirects to the canonical index document so relative links resolve under the documentation prefix. A greedy path maps the remaining requests to object keys. Missing objects and S3 access-denied responses return 404; other client errors from S3 return 400, and upstream server errors return 500.

Documentation GET methods use separate throttling settings. Question and feedback methods retain their existing settings. These are best-effort targets, and all methods share the regional account quota.

The API accepts all binary media types when documentation is enabled because browser requests can send Accept: */*. S3 response bytes pass through without mapping templates or content conversion, and the response Content-Type is forwarded. Lambda request parsing decodes base64 before validating JSON. CORS preflight integrations convert their synthetic responses to text.

Both production review and deploy consume the same built site artifact. The documentation URL is a stack output and a standard String parameter. The default synth remains independent of a local site build.

We considered CloudFront. We do not choose it because the site needs one regional API address and has no measured requirement for edge caching. We considered a Lambda for object reads. We do not choose it because the AWS service integration already performs those reads.

## Consequences

- Documentation is public. Backstage sign-in does not restrict access to these pages.
- Every uncached asset request reaches API Gateway and S3. Browser caching can reduce requests, but there is no edge cache.
- The shared API's server-error metrics include documentation failures.
- API Gateway's response-size limit applies to each file. Deployed verification must compare image and font bytes and check nested pages, search, CORS and JSON query/feedback calls.
- We revisit hosting if measured traffic requires caching or documentation needs a separate access policy.

## Where it lives

| What | Where |
| --- | --- |
| Hosting | `infra/constructs/docs-site-construct.ts` |
| Enablement | `docsSite`; `infra/retrieval-stack.ts`; `infra/deployment-config.ts` |
| Routes | `GET /docs`; `GET /docs/{proxy+}`; `/docs/index.html` |
| GET throttle | 50 requests per second, burst 100 |
| Template checks | `tests/static-stacks.test.ts` |
| Production artifact | `.gitlab-ci.yml`; `site/` |
