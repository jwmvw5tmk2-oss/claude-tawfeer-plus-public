# Claude Tawfeer Plus | توفير بلس

**A checked handoff for Claude conversations, plus optional Claude Code plugins.**

تقدر تنقل المهمة لمحادثة جديدة مع الأرقام والقرارات ومصادرها. اختر الطريقة حسب بيئة عملك.

## Claude.ai · مهارة الحساب

حمّل [ملف المهارة](dist/tawfeer-skill.zip) ثم ارفعه في قسم المهارات إذا كان متاحًا. جرّب «سلّم» على بيانات تجريبية، وراجع النتيجة قبل نقلها لمحادثة جديدة. المهارة اليدوية لا تثبّت إضافات Claude Code.

## Claude Code · optional plugins

Review the [Tawfeer code and placement guide](plugins/tawfeer) before enabling local transcript archiving. Use a compatible installation with plugin hooks.

```sh
claude plugin marketplace add jwmvw5tmk2-oss/claude-tawfeer-plus-public
claude plugin install tawfeer@tawfeer
```

Merge `"prependPlugins": ["tawfeer@tawfeer"]` into your existing Claude settings, preserving existing entries. Restart and check `/tawfeer status`.

[AutoMode Fable](plugins/automode-fable) is an optional extension. It requires a separately installed AutoMode and access to the target model. Routing can increase cost. To opt in, install `claude plugin install automode-fable@tawfeer` and place `automode-fable@tawfeer` in `appendPlugins` after AutoMode. Check availability and pricing first.

## Privacy and verification

The plugin may retain local session material. Review archive access and retention. Redaction can miss sensitive data. Never post real logs or keys. Use synthetic examples for feedback. No guaranteed savings.

Run with Node 24 and a ZIP-capable bsdtar for repacking.

```sh
node skills/pack.mjs
node --test "plugins/*/hooks/*.test.mts" "plugins/*/scripts/*.test.mts" "skills/*.test.mts"
```

[ChatGPT and Codex edition](https://github.com/jwmvw5tmk2-oss/chatgpt-tawfeer-plus-public)
