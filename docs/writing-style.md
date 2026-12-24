# Writing style

We write the documents in `docs/` and the architecture decision records (ADRs) by these rules, so that a colleague who has not seen the system can read every page from start to end. The `AGENTS.md` files keep their own form.

## Voice and tone

We write as a team member who explains the system aloud to a colleague. The tone is plain and practical. A page does not sell the system or dramatise a problem.

- Write in the team voice, "we" for what we built and chose, and give the reason in the same sentence: "We set a monthly AWS budget in order to stop spending when the budget is used up."
- In a procedure, address the reader as "you" or use the imperative: "Run `pnpm install`." Everywhere else, write "we".
- Describe what the system and the code do. Do not use status words such as "proven", "proven live", "prove", "proof", "still open" or "live check". Call what remains "outstanding", and list it on [Status and risks](system/status-and-risks.md).
- State a decision with its reason in the team voice. Do not write "the owner accepted", "the owner decided" or "the owner chose". For an accepted risk, write "This is an accepted risk because ..." with the reason, or "This is an accepted risk." when the risk has no stated reason. The Decided by field of an ADR is the only place that names who decided.

## Sentences

- Use the active voice.
- State facts and decisions in the present tense: "Ingestion runs on Node.js", not "Ingestion will run on Node.js". Use the past tense only for events, such as a release or a test result.
- Say literally what happens. Do not use idioms or metaphors, such as "ships", "gate" for a check, "leans to" or "bake-off". "knock-on consequences" and "design smell" are allowed.
- Say what happens, not what is attempted: "If a sync fails, it sends an email", not "it tries to send an email".
- Do not hedge. Do not write "may or may not", "potentially", "it is expected that" or "should be fine". State what is known, and if something is not known, say that it is not known.
- Use "must" for requirements, "can" for capabilities and "do not" for prohibitions.
- Write a number as digits when the number is the fact ("the sync runs at 2 fixed times a day"), and "a" or "one" when it is an article ("starts an ImportSource run for each source"). Do not start a sentence with a digit.
- Use British spelling in prose. AWS names and code names stay as they are written.
- Split a sentence that carries 2 separate facts or mechanisms into 2 sentences. There is no sentence-length limit.
- Write paragraphs of 1 or 2 sentences about 1 topic. When 3 or more items run in parallel, use a list.
- Describe the system as it is today across every page, not only in ADRs. Leave out negations of removed designs, dead fields or past migrations unless a reader needs a current product boundary (such as "no Jira source" in the employee guide). Design history belongs in ADRs and git, not everyday prose.

## Flow

Each paragraph walks through one topic in the order things happen.

- Open a page or a section with a sentence that defines its subject ("The Budget watcher is a Lambda function that sets the Spend stop.") or states its purpose. Do not repeat the heading word for word, and do not write a sentence about the page, such as "On this page we define each term". A glossary starts with its first entry.
- Use "In order to" only in the middle of a sentence, for a goal: "The sync copies the configured documents into S3 in order to keep the index in line with the source." State the purpose plainly: "in order to send a notification when something breaks", not "in order to tell the Owner". Where each step follows from the one before, use "because", "so", "then" or "which" instead.
- Explain a mechanism in the order it happens and name the actor of each step: "When the actual spend reaches 100 % of the budget, AWS Budgets sends a notification that starts the Budget watcher Lambda, and the Budget watcher sets the Spend stop." Do not write "the monthly budget starts the Budget watcher".
- Say when a step happens ("When every project or space is imported, ImportSource sends an index request") and where data is kept ("in the `FreshnessTable` DynamoDB table").
- Keep one topic in a paragraph. A fact that does not belong to the topic moves to the section it belongs to, or leaves the page.
- Join short statements with connectors such as "then", "so", "because", "which" and "from then on" when each follows from the one before. Do not write runs of 3-word sentences.
- Do not write dense sentences that pack several facts with parentheses and semicolons. Split them, or move the facts into a table.
- Only things that act are the subject of a verb: "To see more about these limits, see the cost control diagrams", not "the diagrams draw the limits".

## Clarity

- Link to the [glossary](glossary.md) or the topic's home page on first mention, adding at most 1 short gloss when needed for the sentence. Do not re-define every component inline on every page.
- Keep user guides (`Use HIBA`) free of AWS implementation detail; explain what the reader sees and does, and link to `How it works` for mechanics.
- Use a term that the [glossary](glossary.md) defines exactly as defined, and do not invent shorthand. Do not use internal shorthand that a reader cannot decode, such as "error kind". Say what happens: "locks the source, so that only one sync of that source runs at a time", not "takes the lock"; "what to check or do first", not "first action"; "in line", not "in step".
- Say whether a value is configurable, and link to the page where its default is set. Do not repeat the default in prose unless the reader needs that number for the task (list intentional copies in [Where each fact is written](when-you-change-something.md#where-each-fact-is-written)), and do not state counts that change with configuration.
- Keep an overview page an overview: no names of error types from the code, no setup history and no detail that a reference page owns. The reader meets a deployed system.
- Capitalise roles (Owner, Developer, and User when it names the role), components and resources (Knowledge Base, Corpus bucket, Budget watcher, Grounding check, Non-answer check, Answer policy, Cost guard, Source lock, Guardrail) and named states (Spend stop). Write concept nouns in lower case, also when the glossary defines them: refusal, question, answer, sync, run, import, ingestion job, last complete sync, draft, evidence, conversation, passage and source (unless it is the name of a configured Source). A glossary entry title and any other heading start with a capital letter, as a sentence does, and the term inside a sentence follows this rule. Use the glossary term for a hard domain concept where confusion causes bugs or wrong mental models, and let plain English words stay plain (rate an answer, reader, cited sources, query decomposition).

## Pages and links

- Give each mechanism, procedure and table one home page (recorded in [Where each fact is written](when-you-change-something.md#where-each-fact-is-written)). A 1-line contextual number or task-critical note may stay where the reader needs it; add intentional copies to the copy list on that page.
- Write a link as part of the narrative, and say why the reader goes there: "To see more detail on the different cases, such as resuming a sync, the ways a sync can end and its limits, read the sync design." Do not write a bare "See X", and do not break an argument with a link.
- Place exact names according to the audience:
  - On **Deploy, Develop, Operate and reference pages**, name settings, states, commands and alarms in backticks directly in the sentence.
  - On **User (`Use HIBA`) and overview pages** (`Start here`, `How it works` overviews and `Decide`), explain in plain words and list exact names in a short table after the prose.
- End a page with its last section. Do not add a Related pages list, a Next link or a recap: the site footer links the previous and next page in menu order, and the menu and search take the reader anywhere else.
- Do not describe the page's own sections in a paragraph. The site shows the table of contents.
- Put 1 sentence above every table that says what a row is: "Each alarm sends mail to the ops topic:". A table has 1 row per item and as many columns as the item needs.
- Put code terms, paths, settings and commands in backticks, exactly as they appear in the code.
- Do not cite commit ids, because git holds the history of a change.
- Do not record when something happened, such as "removed on 2026-12-04" or "until December 2026". Describe the system as it is. The only date on a page is the Date field of an ADR.

## Headings, steps and visuals

- Write headings and page titles in sentence case. A title or heading names its topic or the question its section answers, such as "Alarms and the Spend stop" or "How a question becomes an answer". Do not use counted labels such as "The 2 parts", ids, colon teasers, slogans or taglines. An ADR title is the only title that carries a number. A procedure with a fixed order can number its phases ("1. Prepare", "2. Deploy").
- An item in a list is a fragment or a full sentence. Be consistent within 1 list: write fragments without a full stop, or write full sentences that each end with a full stop. Do not start an item with a bold label.
- Write steps as a numbered list, with the goal, prerequisites, required permissions, command for each step and the observable check after it. Write options as a bulleted list, and use a table for a mapping or a comparison.
- Collapse only rare branches and internals in `??? note "..."` blocks. Keep main reference text, warnings before destructive actions, required permissions and recovery limits open.
- Put a diagram or a step-by-step animation in a collapsible box under the text it illustrates, written as `??? example "Title"`, and say in the sentence before the box what it shows. Keep every visual; when a visual repeats the text, we trim the text, not the visual.

## ADRs

We write every ADR from the [ADR template](adr/template.md).

The system is greenfield, so we write every ADR as if the decision was made from the start. Do not describe what the system did before, a switch from an old design, or a migration. Give the real reason for the choice, such as a company standard, not a comparison with an earlier version.

The template gives the title, the top fields, the order of the Context and the sections that follow. Name each option that was not chosen in 1 or 2 sentences: "We considered X. We did not choose it because Y." The Decision field is 1 sentence in the present tense with no reasoning and no references, and Decided by names Hiba Eldursi.

The title states the rule as a sentence, and the file name is the number, a hyphen and the title in lower case with hyphens. When the title changes, rename the file, then update the links to it and the entry in the [ADR index](adr/index.md).

The "Where it lives" table comes last and lists names only: settings, files and tests. The Context, Decision and Consequences sections do not carry those names in their sentences.

When a decision changes, we rewrite the ADR, and change the Decision field and the Decision section together. Do not add amendment lines.

### Retiring or merging an ADR

An ADR that states no rule of the system is retired, and 2 ADRs that state one rule are merged. In both cases we delete the file instead of marking it superseded.

1. Move the rule that still holds into the ADR that keeps it, or into the page that owns the topic. Rewrite it in that place; do not leave a pointer to the deleted file.
2. Delete the old file.
3. Update every link to it, and update the [ADR index](adr/index.md).
4. Do not reuse the number. The gaps in the numbering are expected, and the index says so.

## Words and patterns to avoid

Do not use these words and patterns in documents, in ADRs or in the replies and summaries that go with them.

- Sentences about the page or the section, such as "This page ...", "This section ...", "On this page we ..." or an Introduction or Overview heading.
- Sentences about the words themselves, such as "Words with a capital letter have 1 meaning in this project". State the meaning of the word.
- Statements that a page is the only description of something. [When you change something](when-you-change-something.md#where-each-fact-is-written) records which page holds each fact.
- Slogans and tagline headings, such as "Ask, sync, operate."
- Rhetorical questions in prose. State the point.
- Run-in labels at the start of a paragraph or a list item, bold or plain, such as "**Backstage:** ..." or "Backstage. Install ...". Use a heading, or open with a plain sentence.
- Em dashes. Use a full stop, a comma, a colon or brackets, and do not use a hyphen as a dash either.
- "Not X, but Y" and "not just X, it is Y". Say Y.
- Groups of 3 for rhythm, such as "fast, simple and reliable". List what is true, however many items that is.
- Stock words: robust, seamless, comprehensive, powerful, leverage, harness, crucial, vital, pivotal, essential and "key" as filler. Give the number, the consequence or the trade-off instead.
- Metaphors such as "backstop" and "surface" for an interface (the idiom rule under Sentences names more). Write the plain verb or noun: "returns", "check", "last limit".
- Filler openers and recaps: "It is important to note", "Overall", "In conclusion", and a closing paragraph that repeats the page.
- The words that the agent file `GLOSSARY.md` at the repository root lists under _Avoid_, such as "operator" or "deployer" for the Owner and "KB" in prose. Use the [glossary](glossary.md) term for hard domain terms; plain words such as "rate an answer", "reader", "cited sources" and "query decomposition" stay plain.

## Rewriting an existing page

A rewrite changes the wording and the order, not the facts. Every number, path, code term and setting stays, unless it is wrong today. Keep the scope of each fact: a result seen in one test stays a test result ("scored 0.11 in a dev test"), not a general rule. Do not widen or narrow a claim. If a fact is wrong today, fix it and say so in the commit message.
