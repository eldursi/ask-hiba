# Writing style

These rules apply to ADRs and to the documents in `docs/`. They do not apply to the decision log or the
`AGENTS.md` files: those keep their current form. The rules come
from the ADRs of the Next e-commerce wiki, which the owner chose as the model (D-295).

## Sentences

- Use the active voice and the team voice ("we").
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

Write for a reader who follows the argument from start to end, the way the Next e-commerce wiki pages read.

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
- Put code terms, paths, settings and commands in backticks, exactly as they appear in the code.
- Do not cite commit ids. Git holds the history of a change.
- Do not record when something happened, such as "removed on 2026-12-04" or "until December 2026".
  Describe the system as it is. The only date on a page is the Date field of an ADR.

## ADRs

Write each ADR from [`adr/template.md`](adr/template.md).

The system is greenfield. Write every ADR as if the decision was made from the start. Do not describe
what the system did before, a switch from an old design, or a migration. Give the real reason for the
choice, such as a company standard, not a comparison with an earlier version.

1. **Title.** The title states the decision as a rule.
2. **Top fields.** Status, Date, Decision and Decided by. The Decision field is 1 sentence in the
   present tense. It states the rule in force, with no reasoning and no references.
3. **Context.** Walk the reader from the problem to the decision:
   1. the current position, or the default
   2. the case that breaks it, with a concrete example
   3. the cost of the problem
4. **Decision.** The full rule, then where it does not apply. Name each option that was not chosen in
   1 or 2 sentences: "We considered X. We did not choose it because Y."
5. **Consequences.** Every consequence, including the negative ones, and what would make us revisit
   the decision.

When a decision changes, rewrite the ADR. Change the Decision field and the Decision section together.
Do not add amendment lines.

## Rewriting an existing page

A rewrite changes the wording and the order, not the facts. Every number, path, code term and setting
stays, unless it is wrong today. Keep the scope of each fact: a result seen in 1 test stays a test
result ("scored 0.11 in a dev test"), not a general rule. Do not widen or narrow a claim. If a fact is wrong today, fix it and say so in the commit message.
