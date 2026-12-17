# Writing style

These rules apply to ADRs and to the documents in `docs/`. They do not apply to the decision log or the
`AGENTS.md` files: those keep their current form. The owner chose
these rules.

## Sentences

- Use the active voice.
- State facts and decisions in the present tense: "Ingestion runs on Node.js", not "Ingestion will run
  on Node.js". Use the past tense only for events, such as a release or a test result.
- Say literally what happens. Do not use idioms or metaphors, such as "ships", "gate" for a check,
  "leans to" or "bake-off". "knock-on consequences" and "design smell" are allowed.
- Do not hedge. Do not write "may or may not", "potentially", "it is expected that" or "should be
  fine". State what is known. If something is not known, say that it is not known.
- Use "must" for requirements, "can" for capabilities and "do not" for prohibitions.
- Write numbers as digits.
- Define each technical term in 1 short sentence the first time it appears on the page.
- There is no sentence-length limit.

## Flow

Write for a reader who follows the argument from start to end.

- Write in the team voice: "We run ingestion twice a day", "We chose S3 Vectors because ...".
- Carry the argument with connectors: "Then", "Additionally", "Although", "Therefore", "In order to",
  "As a result". Each sentence follows from the one before it.
- Mix sentence length. Context and explanation use long sentences that hold a cause and its effect
  together. Decisions, rules and bullets are short.
- Open each section with what it is for, in 1 sentence, before the detail.
- Do not put file paths, setting names, decision ids, ADR numbers or test names in the middle of a
  sentence. They break the reading. Explain in plain words first. Then, after the argument, list the
  exact names in a short table or list, or give 1 link at the end of the section.
- Do not write dense sentences that pack several facts with parentheses and semicolons. Split them, or
  move the facts into a table.

## Pages

- Explain the point on the page itself. A reader must not need to open another page to follow the
  argument.
- Keep cross-references few, and keep them out of the prose (see Flow). 1 link to the page that holds
  the detail is enough.
- Write steps as a numbered list and options as a bulleted list.
- End each page with a short "Related pages" list: 1 to 3 pages a reader needs next, and the first page of its menu section, each with 1 line that says why. An ADR lists the ADR index and the 1 to 3 pages that implement its decision. The 4 Start here pages end with a "Next" link instead.
- Write headings in sentence case. A heading says what its section contains, as in "The 3 cost limits". It is not a slogan or a tagline.
- Put code terms, paths, settings and commands in backticks, exactly as they appear in the code.
- Do not cite commit ids. Git holds the history of a change.
- Do not record when something happened, such as "removed on 2026-12-04" or "until December 2026".
  Describe the system as it is. The only date on a page is the Date field of an ADR.

## ADRs

Write each ADR from [`adr/template.md`](adr/template.md).

The system is greenfield. Write every ADR as if the decision was made from the start. Do not describe
what the system did before, a switch from an old design, or a migration. Give the real reason for the
choice, such as a company standard, not a comparison with an earlier version.

1. Title: the title states the decision as a rule.
2. Top fields: Status, Date, Decision and Decided by. The Decision field is 1 sentence in the
   present tense. It states the rule in force, with no reasoning and no references.
3. Context: walk the reader from the problem to the decision:
   1. the current position, or the default
   2. the case that breaks it, with a concrete example
   3. the cost of the problem
4. Decision: the full rule, then where it does not apply. Name each option that was not chosen in
   1 or 2 sentences: "We considered X. We did not choose it because Y."
5. Consequences: every consequence, including the negative ones, and what would make us revisit
   the decision.

When a decision changes, rewrite the ADR. Change the Decision field and the Decision section together.
Do not add amendment lines.

### Titles and file names

The title of an ADR states the rule as a sentence, such as "A library must remove more code than it adds". A topic label such as "Library policy" does not say what the rule is.

The file name is the number, a hyphen and the title in lower case with hyphens: `0014-a-library-must-remove-more-code-than-it-adds.md`. The file name always matches the title. When the title changes, rename the file, then update the links to it and the entry in the [ADR index](adr/index.md).

### Where it lives

The table "Where it lives" comes after the Consequences section of an ADR, and only the "Related pages" list follows it. It comes after the argument and lists the exact names behind the decision: settings, files, tests and decision-log entries. The Context, Decision and Consequences sections do not carry those names in their sentences. The table lists names and does not add reasoning that the argument lacks.

### Retiring or merging an ADR

An ADR that states no rule of the system is retired, and 2 ADRs that state 1 rule are merged. In both cases we delete the file, we do not mark it superseded.

1. Move the rule that still holds into the ADR that keeps it, or into the page that owns the topic. Rewrite it in that place; do not leave a pointer to the deleted file.
2. Delete the old file.
3. Update every link to it, and update the [ADR index](adr/index.md).
4. Do not reuse the number. The gaps in the numbering are expected, and the index says so.

The decision log can keep the history of the change. The ADR does not.

## Avoid

These words and patterns read as machine-written text. Do not use them in documents, in ADRs or in the replies and summaries that go with them.

- Slogans and tagline headings, such as "Ask, sync, operate."
- Rhetorical questions. State the point.
- Bold run-in labels at the start of a paragraph or a list item. Use a heading, or open with a plain sentence.
- Em dashes. Use a full stop, a comma, a colon or brackets. Do not use a hyphen as a dash either.
- "Not X, but Y" and "not just X, it is Y". Say Y.
- Groups of 3 for rhythm, such as "fast, simple and reliable". List what is true, however many items that is.
- Stock words: robust, seamless, comprehensive, powerful, leverage, harness, crucial, vital, pivotal, essential and "key" as filler. Give the number, the consequence or the trade-off instead.
- Metaphors that the first rule already names, such as "ships", "gate" for a check, "backstop", "bake-off" and "surface" for an interface. Write the plain verb or noun: "returns", "check", "last limit".
- Filler openers and recaps: "It is important to note", "Overall", "In conclusion", and a closing paragraph that repeats the page.
- The words that `GLOSSARY.md` lists under _Avoid_, such as "operator" for the Owner or the Deployer and "KB" in prose. Use the glossary term.

## Rewriting an existing page

A rewrite changes the wording and the order, not the facts. Every number, path, code term and setting
stays, unless it is wrong today. Keep the scope of each fact: a result seen in 1 test stays a test
result ("scored 0.11 in a dev test"), not a general rule. Do not widen or narrow a claim. If a fact is wrong today, fix it and say so in the commit message.

## Related pages

- [ADR index](adr/index.md): the decision records by theme.
- [When you change something](when-you-change-something.md): the entry page of Develop.

All pages: [docs home](index.md).
