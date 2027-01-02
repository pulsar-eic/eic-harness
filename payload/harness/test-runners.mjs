// How each test runner says "N tests passed", from real output of each one (test-runners.test.mjs).
// A summary is evidence only when at least one test ran, none did not pass and none was skipped.
// A runner that hides skipped tests is accepted only in the form that shows them.
const count = (text) => Number(text ?? 0);

// A line is good, bad or silent. Every bad line voids the run; the good lines are the proof.
const byLine = (judge) => (lines) => {
  const good = [];
  for (const line of lines) {
    const verdict = judge(line);
    if (verdict === false) return [];
    if (verdict) good.push(line);
  }
  return good;
};

export const RUNNERS = [
  {
    // Without -v Go prints the same `ok` for a package whose tests were all skipped.
    id: 'go', command: /^go (?:-C [\w./-]+ )?test (?=(?:.* )?-v(?:=true)?(?: |$))/, refuse: /(?:^| )-(?:c|n|list|exec)(?:=| |$)/,
    read: (lines) => {
      if (lines.some((line) => /^(?:--- (?:SKIP|FAIL)|FAIL\b|panic:)|\[(?:build|setup) failed\]/.test(line)) || !lines.some((line) => /^--- PASS: /.test(line))) return [];
      return lines.filter((line) => /^ok\s+\S+\s+(?:[\d.]+s|\(cached\))(?:\s+coverage: .*)?$/.test(line));
    },
  },
  {
    id: 'rust', command: /^cargo (?:\+[\w.-]+ )?(?:test|nextest run)(?= |$)/, refuse: /--(?:no-run|list|help)\b/,
    read: byLine((line) => {
      const next = /^Summary \[.*\]\s+(\d+) tests? run: (\d+) passed(.*)$/.exec(line);
      if (next) return next[1] === next[2] && count(next[1]) > 0 && !/[1-9]\d* (?:failed|skipped|timed out)/.test(next[3]);
      const end = /^test result: (\w+)\. (\d+) passed; (\d+) failed; (\d+) ignored;/.exec(line);
      if (!end) return /^error(?:\[|:)/.test(line) ? false : null;
      // An empty binary or doc-test section is normal: it neither proves nor refutes.
      return end[1] !== 'ok' || count(end[3]) || count(end[4]) ? false : count(end[2]) > 0 || null;
    }),
  },
  {
    id: 'maven', command: /^(?:\.\/)?mvnw? (?=(?:.* )?(?:test|verify|package|install)(?: |$))/, refuse: /skipTests|maven\.test\.(?:skip|failure\.ignore)|(?:^| )(?:-h|--help|-fn|--fail-never)(?: |$)/,
    read: (lines) => {
      if (!lines.some((line) => /BUILD SUCCESS$/.test(line))) return [];
      return byLine((line) => {
        const end = /Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)/.exec(line);
        if (!end) return null;
        return count(end[2]) || count(end[3]) || count(end[4]) ? false : count(end[1]) > 0 || null;
      })(lines);
    },
  },
  {
    // The task line proves that the tests ran now: UP-TO-DATE and FROM-CACHE executed nothing.
    id: 'gradle', command: /^(?:\.\/)?gradlew? (?=(?:.* )?[\w:]*[tT]est\w*(?: |$))(?=(?:.* )?--console=plain(?: |$))/, refuse: /(?:^| )(?:-x|--exclude-task|-m|--dry-run|--continue|--help|-h)(?: |$)/,
    read: (lines) => {
      const ran = lines.some((line) => {
        const task = /^> Task :(?:[\w.-]+:)*(\w+)$/.exec(line)?.[1] ?? '';
        return /^test$|Test$/.test(task) && !/^(?:compile|process|package|generate|assemble)/.test(task);
      });
      // With ignoreFailures the build is green even when tests are red: its result alone proves nothing.
      if (!ran || lines.some((line) => /^BUILD FAILED|\b(?:FAILED|SKIPPED)$|\bThere were failing tests\b|^\d+ tests? completed, .*[1-9]\d* (?:failed|skipped)\b/.test(line))) return [];
      return lines.filter((line) => /^BUILD SUCCESSFUL in \S/.test(line));
    },
  },
  {
    id: 'dotnet', command: /^dotnet test(?= |$)/, refuse: /(?:^| )(?:--list-tests|-t|--help|-h|-\?)(?: |$)/,
    read: byLine((line) => {
      const classic = /^(\w+)!\s+- Failed:\s*(\d+), Passed:\s*(\d+), Skipped:\s*(\d+), Total:\s*(\d+)/.exec(line);
      if (classic) return classic[1] === 'Passed' && classic[3] === classic[5] && count(classic[3]) > 0;
      const modern = /^Test summary: total: (\d+), failed: (\d+), succeeded: (\d+), skipped: (\d+)/.exec(line);
      if (modern) return modern[1] === modern[3] && count(modern[1]) > 0;
      return /\berror (?:CS|MSB|FS)\d+/.test(line) ? false : null;
    }),
  },
  {
    id: 'ruby', command: /^(?:bundle exec )?(?:rspec|rake (?:test|spec)(?::\w+)*|ruby (?:-I\w+ )?(?:test|spec)\/[\w./-]+\.rb|(?:bin\/)?rails test(?::\w+)*)(?= |$)|^bin\/rails test(?= |$)/, refuse: /--(?:dry-run|help|version)\b/,
    read: byLine((line) => {
      const spec = /^(\d+) examples?, (\d+) failures?(.*)$/.exec(line);
      if (spec) return count(spec[1]) > 0 && !count(spec[2]) && !spec[3].trim();
      const mini = /^(\d+) (?:runs|tests), \d+ assertions, (\d+) failures, (\d+) errors(.*)$/.exec(line);
      if (mini) return count(mini[1]) > 0 && !count(mini[2]) && !count(mini[3]) && !/[1-9]\d* (?:skips|pendings|omissions)/.test(mini[4]);
      return null;
    }),
  },
  {
    id: 'php', command: /^(?:php )?(?:\.\/)?vendor\/bin\/(?:phpunit|pest)(?= |$)|^(?:composer|php artisan) test(?= |$)/, refuse: /--(?:list-\S+|help|version|do-not-fail\S*)\b/,
    read: byLine((line) => {
      if (/^(?:FAILURES!|ERRORS!|WARNINGS!|OK, but |No tests executed)/.test(line)) return false;
      if (/^OK \([1-9]\d* tests?, \d+ assertions?\)$/.test(line)) return true;
      const pest = /^Tests:\s+(.*?)\s*\(\d+ assertions?\)$/.exec(line);
      return pest ? /^[1-9]\d* passed$/.test(pest[1]) : null;
    }),
  },
  {
    id: 'elixir', command: /^mix test(?= |$)/, refuse: /--(?:help|listen-on-stdin)\b/,
    read: byLine((line) => {
      const end = /^((?:\d+ (?:doctests?|propert(?:y|ies)|tests?), )+)(\d+) failures?(.*)$/.exec(line);
      return end ? /[1-9]/.test(end[1]) && !count(end[2]) && !end[3].trim() : null;
    }),
  },
  {
    id: 'dart', command: /^(?:dart|flutter) test(?= |$)/, refuse: /--(?:help|run-skipped=false)\b/,
    read: byLine((line) => {
      const end = /^\d+:\d+ \+(\d+)((?: [~-]\d+)*): (All tests passed!|Some tests failed\.|No tests ran\.)$/.exec(line);
      return end ? count(end[1]) > 0 && !end[2] && end[3] === 'All tests passed!' : null;
    }),
  },
  {
    id: 'swift', command: /^swift test(?= |$)/, refuse: /(?:^| )(?:--?list-tests|list|--help|--skip-build-tests)(?: |$)/,
    read: byLine((line) => {
      const xc = /^Executed (\d+) tests?, with (?:(\d+) tests? skipped and )?(\d+) failures?/.exec(line);
      // Swift prints both frameworks, and the one the project does not use says 0.
      if (xc) return count(xc[2]) || count(xc[3]) ? false : count(xc[1]) > 0 || null;
      if (/^\S+\s+Test run with \d+ tests?.* failed\b|^\S+\s+Test .* (?:skipped|failed)\b|^error:/.test(line)) return false;
      return /^\S+\s+Test run with [1-9]\d* tests?.* passed after /.test(line) || null;
    }),
  },
  {
    id: 'ctest', command: /^ctest(?= |$)/, refuse: /(?:^| )(?:-N|--show-only\S*|--help|-V?h)(?: |$)/,
    read: byLine((line) => {
      if (/^The following tests (?:did not run|FAILED)|^No tests were found/.test(line)) return false;
      return /^100% tests passed, 0 tests failed out of [1-9]\d*$/.test(line) || null;
    }),
  },
  {
    id: 'bun', command: /^bun (?:--cwd [\w./-]+ )?test(?= |$)/, refuse: /--(?:help|watch|pass-with-no-tests|only|todo)\b/,
    read: byLine((line) => {
      if (/^[1-9]\d* (?:fail|skip|todo|error)s?$/.test(line)) return false;
      return /^[1-9]\d* pass$/.test(line) || null;
    }),
  },
  {
    id: 'deno', command: /^deno test(?= |$)/, refuse: /--(?:no-run|help|watch\S*|permit-no-files)\b/,
    read: byLine((line) => {
      const end = /^(ok|FAILED) \| (\d+) passed.*? \| (\d+) failed(.*)$/.exec(line);
      return end ? end[1] === 'ok' && count(end[2]) > 0 && !/ignored|filtered/.test(end[4]) : null;
    }),
  },
  {
    id: 'unittest', command: /^(?:(?:uv|poetry) run )?python3? -m unittest(?= |$)/, refuse: /(?:^| )(?:-h|--help)(?: |$)/,
    read: (lines) => (lines.some((line) => /^OK$/.test(line)) && !lines.some((line) => /^(?:FAILED|OK \(|NO TESTS RAN|Ran 0 tests)/.test(line)) ? lines.filter((line) => /^Ran [1-9]\d* tests? in [\d.]+s$/.test(line)) : []),
  },
];

/** The runner of a command, or null. A project may add its own as { command, success }. */
export function runnerOf(command, own = []) {
  const mine = own.find((item) => command === item.command || command.startsWith(`${item.command} `));
  if (mine) {
    const whole = new RegExp(`^(?:${mine.success})$`);
    return { id: 'progetto', read: (lines) => lines.filter((line) => Number(whole.exec(line)?.[1]) > 0) };
  }
  return RUNNERS.find((item) => item.command.test(command) && !item.refuse.test(command)) ?? null;
}

/** A known runner called in a way that runs nothing, or hides what it did not run. */
export const refused = (command) => RUNNERS.some((item) => item.command.test(command) && item.refuse.test(command));
