---
paths: ["**/*.{ts,tsx,js,jsx,mjs,py,go,rs,java,kt,scala,cs,fs,rb,php,ex,exs,dart,swift,c,cc,cpp,h,hpp,sql,sh}"]
description: Baseline for every source file, whatever the language
---

- Write in the idiom of this language and of the nearest module: naming, errors, folders, test style. Do not
  bring the habits of another stack.
- Keep the type checker, compiler and linter of the project strict: no `any`, unchecked cast, `unwrap`, `!!`,
  `@SuppressWarnings` or `# type: ignore` without the reason next to it.
- Never swallow an error. Handle it, or pass it on with what the caller needs to act.
- Raw SQL only when parameterized, justified next to the query and covered by a test.
- No debug output in committed code; use the project logger, without secrets or personal data.
- A new behaviour has a test that fails without it. A new entry point also tests invalid input and a user
  without permission.
- A new dependency, language or build tool needs the user's yes.
