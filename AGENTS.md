# Repository guidance

For Open SaaS or Wasp behavior, fetch the relevant raw Markdown documentation from https://docs.opensaas.sh/llms.txt; use https://wasp.sh/llms.txt when Open SaaS does not cover it. Keep documentation reads scoped to the task.

Preserve workspace isolation and the membership rechecks around background work. Do not treat frontend visibility as authorization.

Use `.github/workflows/verify.yml` for the verified setup and commands. It checks both scheduler and fieldnotes against PostgreSQL, builds/compiles Wasp, checks scheduler migrations or module parity, and runs integration tests. A check on only one app is not evidence for both.

Define an observable completion criterion before a behavior change. Use a small regression test or a real interaction when it provides meaningful evidence. Report checks actually run and any blockers; do not weaken checks to obtain a pass.

Keep persistent instructions limited to project facts, constraints and commands that are not reliably discoverable. Put enforceable requirements in tests or CI, and read detailed documentation only when relevant.
